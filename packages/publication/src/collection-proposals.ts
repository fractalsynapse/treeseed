import type { Context } from 'cordis';
import type { PoolClient } from 'pg';
import { definePlugin } from '../../sdk/src/sdk.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { commitIntent } from '../../runtime/src/idempotency.ts';
import { PublishingError, recordId } from '../../runtime/src/record-input.ts';
import { PublishingAgentProblem, type PublishingAgent } from '../../access/src/publishing-agent-access.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { workspaceEditionPath } from '../../knowledge/src/publishing-references.ts';
import type {} from '../../knowledge/src/publishing-editorial.ts';
import type {} from '../../knowledge/src/publishing-evidence.ts';
import { standaloneWorkspaceId as workspace } from '../../workspace/src/working-groups.ts';
import type { Collection, Edition } from './collections.ts';
import { proposalInput, sameProposalBase, type ProposalAgent, type ProposalBase, type ProposalEdition, type ProposalInput,
  type ProposalIssue, type ProposalState, type ProposalValidation } from './collection-proposal-contract.ts';

type Query = Pick<PoolClient, 'query'>;
type Stored = { revision: number; base_release_id: string | null; base_withdrawn: boolean; editions: string[]; note: string };
type Head = { id: string; withdrawn: boolean; number: number };
type CandidateQuery = { q?: unknown; page?: unknown; book?: unknown };

const conflict = (message = 'The proposal changed. Reopen it before continuing.') => new PublishingError(409, message);
const requiredGrant = () => new PublishingAgentProblem('scope_required', 'An active proposal grant for this collection is required.');
const storedBase = (row: Stored): ProposalBase => row.base_release_id ? { id: row.base_release_id, withdrawn: row.base_withdrawn } : null;
const latestBase = (row?: Head): ProposalBase => row ? { id: row.id, withdrawn: row.withdrawn } : null;
const size = 30;

function collectionProposals(ctx: Context) {
  const { publishingDatabase: pool, publishingBooks: books, publishingCollections: collections, publishingReleaseService: releases } = ctx;

  async function inputs(db: Query, entry: Collection) {
    const { rows: [row] } = await db.query<Stored>('SELECT * FROM publishing_collection_proposals WHERE collection_id=$1', [entry.id]);
    const { rows: [head] } = await db.query<Head>(`
      SELECT p.id,p.withdrawn_at IS NOT NULL AS withdrawn,(count(*) OVER ())::integer AS number
      FROM publications p JOIN publication_series s ON s.workspace_id=p.workspace_id AND s.slug=p.slug
      WHERE p.workspace_id=$1 AND p.slug=$2 AND s.source_kind='collection' ORDER BY p.publication_sequence DESC LIMIT 1`,
    [workspace, entry.slug]);
    return { row, head };
  }

  async function exactEditions(db: Query, group: string, pins: string[]) {
    if (!pins.length) return [];
    const { rows } = await db.query<{ id: string }>(`
      SELECT e.id FROM unnest($3::text[]) WITH ORDINALITY pin(id, position)
      JOIN document_editions e ON e.id=pin.id JOIN documents d ON d.id=e.document_id
      WHERE d.workspace_id=$1 AND d.team_id=$2 AND d.document_type='book' ORDER BY pin.position`, [workspace, group, pins]);
    return books.pinnedEditions(db, group, rows.map(row => row.id));
  }

  async function choices(db: Query, editions: Edition[]) {
    const states = await ctx.get('publishingEditorial')?.status(editions.map(edition => edition.id), db);
    return editions.map(({ id, book_id: book, title, number }): ProposalEdition => {
      const editorial = states?.get(id);
      return { id, book, title, number, path: workspaceEditionPath(book, id), ...(editorial && { editorial }) };
    });
  }

  async function state(db: Query, entry: Collection, { row, head }: Awaited<ReturnType<typeof inputs>>): Promise<ProposalState> {
    const latest = latestBase(head);
    const base = row ? storedBase(row) : latest;
    const { rows: [legacy] } = !row && !head ? await db.query<{ editions: string[] }>(
      'SELECT editions FROM tree_imported_collection_pins WHERE collection_id=$1', [entry.id]) : { rows: [] };
    const release = !row && head && !head.withdrawn
      ? await releases.findRelease<{ manifest?: { id: string }[] }>(db, workspace, head.id) : undefined;
    const baseline = release && await releases.openedRelease(release);
    const pins = row?.editions ?? baseline?.payload.manifest?.map(edition => edition.id) ?? legacy?.editions ?? [];
    const manifest = await choices(db, await exactEditions(db, entry.group_id, [...new Set(pins)]));
    const items = new Map(manifest.map(edition => [edition.id, edition]));
    const { rows: [prior] } = base && base.id !== latest?.id ? await db.query<{ number: number }>(`
      SELECT count(*)::integer AS number FROM publications p JOIN publications b
        ON b.workspace_id=p.workspace_id AND p.slug=b.slug AND p.publication_sequence<=b.publication_sequence
      WHERE b.workspace_id=$1 AND b.id=$2 AND b.slug=$3`, [workspace, base.id, entry.slug]) : { rows: [] };
    return { collection: entry.id, title: entry.title, revision: row?.revision ?? 0, base, latest,
      baseNumber: prior?.number ?? (base ? head?.number ?? null : null), latestNumber: head?.number ?? null,
      editions: pins.map(id => ({ id, item: items.get(id) ?? null })), note: row?.note ?? '' };
  }

  async function discover(db: Query, entry: Collection, filter: CandidateQuery) {
    const q = typeof filter.q === 'string' ? filter.q.trim().slice(0, 160) : '';
    const book = filter.book ? recordId(filter.book) : null;
    const page = Math.max(1, Math.min(10000, Math.trunc(Number(filter.page)) || 1));
    const { rows } = await db.query<{ id: string }>(`SELECT e.id FROM document_editions e JOIN documents d ON d.id=e.document_id
      WHERE d.workspace_id=$1 AND d.team_id=$2 AND d.document_type='book'
        AND ($3::text IS NULL OR d.id=$3)
        AND ($4='' OR strpos(lower(COALESCE(e.content->>'title',d.title)),lower($4))>0
          OR strpos(lower(d.title),lower($4))>0)
      ORDER BY lower(d.title),d.id,e.number DESC LIMIT $5 OFFSET $6`, [workspace, entry.group_id, book, q, size + 1, (page - 1) * size]);
    const items = await choices(db, await books.pinnedEditions(db, entry.group_id, rows.slice(0, size).map(row => row.id)));
    return { proposal: await state(db, entry, await inputs(db, entry)), items, more: rows.length > size };
  }

  async function validate(db: Query, entry: Collection, input: ProposalInput, data: Awaited<ReturnType<typeof inputs>>): Promise<ProposalValidation> {
    const issues: ProposalIssue[] = [];
    const add = (severity: ProposalIssue['severity'], code: ProposalIssue['code'], message: string, edition?: string) =>
      issues.push({ severity, code, message, ...(edition && { edition }) });
    if (input.revision !== (data.row?.revision ?? 0)) add('blocking', 'stale_revision', 'Someone saved a newer proposal. Reopen it to continue.');
    if (!sameProposalBase(input.base, latestBase(data.head))) add('blocking', 'stale_base', 'The collection’s release changed. Use the latest base to keep your selections and check them again.');
    if (!input.editions.length) add('blocking', 'empty', 'Add at least one book to the release.');
    const exact = await exactEditions(db, entry.group_id, [...new Set(input.editions)]);
    const index = new Map(exact.map(edition => [edition.id, edition]));
    const seen = new Set<string>();
    for (const id of input.editions) {
      const edition = index.get(id);
      if (!edition) add('blocking', 'unavailable_edition', 'A selected edition is no longer available in this working group.', id);
      else if (seen.has(edition.book_id)) add('blocking', 'duplicate_book', 'Choose one edition of “' + edition.title + '”.', id);
      else seen.add(edition.book_id);
    }
    const related = new Set(exact.flatMap(edition => edition.related && !index.has(edition.related) ? [edition.related] : []));
    const targets = new Map((await exactEditions(db, entry.group_id, [...related])).map(edition => [edition.id, edition.title]));
    const evidence = ctx.get('publishingEvidence');
    for (const edition of exact) {
      if (edition.related && related.has(edition.related)) {
        const target = targets.get(edition.related);
        add('warning', 'omitted_related', '“' + edition.title + '” links to ' + (target ? 'an exact edition of “' + target + '”' : 'a related edition') +
          ' that readers won’t get in this release.', edition.id);
      }
      const access = await evidence?.publicationAccess(db, entry.group_id, edition.markdown);
      if (access?.missing.length) add('blocking', 'missing_evidence',
        '“' + edition.title + '” uses evidence that can’t be opened: ' + access.missing.join(', ') + '.', edition.id);
      if (access?.hidden.length) add('warning', 'private_evidence',
        'Some evidence in “' + edition.title + '” stays private: ' + access.hidden.join(', ') + '.', edition.id);
    }
    return { ready: !issues.some(issue => issue.severity === 'blocking'), issues };
  }

  async function grant(db: Query, id: string, agent: PublishingAgent) {
    const { rows: [row] } = await db.query<Actor & { revoked: boolean; expired: boolean; binding: string }>(`
      SELECT u.id,u.email,u.administrator,g.revoked_at IS NOT NULL AS revoked,g.expires_at<=now() AS expired,extract(epoch FROM g.expires_at)::text AS binding
      FROM publishing_collection_proposal_grants g JOIN tree_users u ON u.id=g.sponsor_id
      WHERE g.collection_id=$1 AND g.agent_subject=$2 AND g.agent_client=$3 AND g.sponsor_id=$4`,
    [recordId(id), agent.subject, agent.client, agent.sponsor]);
    if (!row) throw requiredGrant();
    if (row.revoked) throw new PublishingAgentProblem('grant_revoked', 'This collection proposal grant has been revoked.');
    if (row.expired) throw new PublishingAgentProblem('grant_expired', 'This collection proposal grant has expired.');
    try { return { entry: await collections.collection(row, id, 'editor', db), sponsor: { id: row.id, email: row.email, administrator: row.administrator }, binding: row.binding }; }
    catch (error) {
      if (error instanceof PublishingError) throw requiredGrant();
      throw error;
    }
  }

  async function save(db: Query, entry: Collection, input: ProposalInput) {
    await releases.lockReleases(db, workspace);
    const data = await inputs(db, entry);
    const validation = await validate(db, entry, input, data);
    if (validation.issues.some(issue => issue.code === 'stale_revision' || issue.code === 'stale_base')) {
      throw conflict(validation.issues.find(issue => issue.code === 'stale_revision' || issue.code === 'stale_base')?.message);
    }
    if (!validation.ready) return { validation, saved: null };
    const { rows: [row] } = await db.query<Stored>(`INSERT INTO publishing_collection_proposals
      (collection_id,revision,base_release_id,base_withdrawn,editions,note) VALUES ($1,1,$2,$3,$4,$5)
      ON CONFLICT (collection_id) DO UPDATE SET revision=publishing_collection_proposals.revision+1,base_release_id=EXCLUDED.base_release_id,
        base_withdrawn=EXCLUDED.base_withdrawn,editions=EXCLUDED.editions,note=EXCLUDED.note,updated_at=now()
      RETURNING *`, [entry.id, input.base?.id ?? null, input.base?.withdrawn ?? false, input.editions, input.note ?? '']);
    return { validation, saved: await state(db, entry, { row, head: data.head }) };
  }

  return {
    async discover(actor: Actor, id: string, filter: CandidateQuery) {
      return inTransaction(pool, async db => discover(db, await collections.collection(actor, id, 'editor', db), filter));
    },
    async validate(actor: Actor, id: string, value: unknown) {
      return inTransaction(pool, async db => {
        const entry = await collections.collection(actor, id, 'editor', db);
        return validate(db, entry, proposalInput(value), await inputs(db, entry));
      });
    },
    async save(actor: Actor, id: string, value: unknown) {
      return inTransaction(pool, async db => save(db, await collections.collection(actor, id, 'editor', db), proposalInput(value)));
    },
    async agents(actor: Actor, id: string): Promise<ProposalAgent[]> {
      await collections.collection(actor, id, 'editor');
      const agents = ctx.get('publishingAgentAccess')?.sponsoredAgents(actor.id) ?? [];
      if (!agents.length) return [];
      const { rows } = await pool.query<{ agent_subject: string; agent_client: string }>(`
        SELECT agent_subject,agent_client FROM publishing_collection_proposal_grants
        WHERE collection_id=$1 AND sponsor_id=$2 AND revoked_at IS NULL AND expires_at>now()`, [id, actor.id]);
      return agents.map(agent => ({ name: agent.name, subject: agent.subject,
        granted: rows.some(row => row.agent_subject === agent.subject && row.agent_client === agent.client) }));
    },
    async setGrant(actor: Actor, id: string, subject: string, enabled: boolean) {
      await inTransaction(pool, async db => {
        await collections.collection(actor, id, 'editor', db);
        const agent = ctx.get('publishingAgentAccess')?.sponsoredAgents(actor.id).find(item => item.subject === subject);
        if (!agent) throw new PublishingError(422, 'Choose one of your enrolled agents.');
        const scope = [id, agent.subject, agent.client, actor.id];
        if (enabled) await db.query(`INSERT INTO publishing_collection_proposal_grants
          (collection_id,agent_subject,agent_client,sponsor_id,expires_at) VALUES ($1,$2,$3,$4,now()+interval '24 hours')
          ON CONFLICT (collection_id,agent_subject,agent_client,sponsor_id) DO UPDATE SET expires_at=EXCLUDED.expires_at,revoked_at=NULL`, scope);
        else await db.query(`UPDATE publishing_collection_proposal_grants SET revoked_at=now()
          WHERE collection_id=$1 AND agent_subject=$2 AND agent_client=$3 AND sponsor_id=$4 AND revoked_at IS NULL`, scope);
      });
    },
    authorizeAgent: grant,
    agentFind: (agent: PublishingAgent, id: string, filter: CandidateQuery) =>
      inTransaction(pool, async db => discover(db, (await grant(db, id, agent)).entry, filter)),
    agentValidate: (agent: PublishingAgent, id: string, value: unknown) => inTransaction(pool, async db => {
      const { entry } = await grant(db, id, agent);
      return validate(db, entry, proposalInput(value), await inputs(db, entry));
    }),
    async agentSave(agent: PublishingAgent, id: string, request: string, value: unknown) {
      const input = proposalInput(value);
      return commitIntent(pool, { workspaceId: workspace, actorId: 'proposal:' + JSON.stringify([agent.subject, agent.client, agent.sponsor]),
        operationId: 'saveCollectionProposal', targetId: recordId(id), idempotencyKey: recordId(request), normalizedInput: input }, {
        authorize: async db => { await grant(db, id, agent); },
        execute: async db => save(db, (await grant(db, id, agent)).entry, input),
      }, conflict);
    },
    async savedRevision(db: Query, entry: Collection) {
      const { row, head } = await inputs(db, entry);
      return row && sameProposalBase(storedBase(row), latestBase(head)) ? row.revision : undefined;
    },
    async ready(db: Query, entry: Collection, revision: number) {
      const data = await inputs(db, entry);
      if (!data.row || data.row.revision !== revision) throw conflict('Save the current proposal before previewing.');
      const { editions, note } = data.row;
      const validation = await validate(db, entry, { revision, base: storedBase(data.row), editions, note }, data);
      if (!validation.ready) throw conflict(validation.issues.find(issue => issue.severity === 'blocking')?.message);
      return { pins: editions, warnings: validation.issues.map(issue => issue.message) };
    },
  };
}

declare module 'cordis' { interface Context { publishingCollectionProposals: ReturnType<typeof collectionProposals>; } }

export default definePlugin({
  catalogScoped: true,
  provides: ['publishingCollectionProposals'],
  inject: ['publishingDatabase', 'publishingBooks', 'publishingCollections', 'publishingReleaseService'],
  appendedMigrations: ['../../../config/postgres/migrations/026_publishing_collection_proposals.sql'],
  apply(ctx) { ctx.provide('publishingCollectionProposals', collectionProposals(ctx)); },
});
