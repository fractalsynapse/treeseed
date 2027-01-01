import { randomUUID } from 'node:crypto';
import type { Context } from 'cordis';
import type { PoolClient } from 'pg';
import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { PublishingAgentProblem, type PublishingAgent } from '../../access/src/publishing-agent-access.ts';
import { digestJson } from '../../runtime/src/digest.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { PublishingError, recordId } from '../../runtime/src/record-input.ts';
import { standaloneWorkspaceId } from '../../workspace/src/working-groups.ts';
import { outlineFromEdition, outlineMarkdown, validateBookOutline, type BookOutline } from './book-outline.ts';
import type {} from './publishing-evidence.ts';
import { evidencePlacements, replaceEvidenceMarker, writeEvidenceLink } from './evidence-links.ts';
import { invalidEvidence, normalizePlacement, unavailableEvidence, type EvidenceFields } from './evidence-input.ts';
import { workspaceEditionPath } from './publishing-references.ts';

export type DraftEdition = { book: string; edition: string; number: number; path: string };
type DraftRow = {
  id: string; owner_id: string; group_id: string; book_id: string | null; base_id: string | null;
  base_number: number | null; related_id: string | null; revision: number; outline: BookOutline; saved: DraftEdition | null;
};
export type BookDraft = ReturnType<typeof draftDetails>;
export type DraftAgent = { subject: string; name: string; expiresAt?: string; evidence?: boolean };
type DraftGrant = { agent_subject: string; agent_client: string; expires_at: Date; revoked_at: Date | null; evidence: boolean };
type Principal = Actor | PublishingAgent;

const unavailable = () => new PublishingError(404, 'This private draft is unavailable.');
const changed = () => new PublishingError(409, 'This draft changed. Open the latest saved draft before continuing.');
const scopeRequired = () => new PublishingAgentProblem('scope_required', 'This draft needs an active grant from its owner.');
const isAgent = (principal: Principal): principal is PublishingAgent => 'kind' in principal;

function draftDetails(row: DraftRow) {
  return { draft: row.id, group: row.group_id, book: row.book_id, base: row.base_id, baseNumber: row.base_number,
    revision: row.revision, outline: row.outline, saved: row.saved };
}

function publishingDrafts(ctx: Context) {
  const pool = ctx.publishingDatabase;
  const books = ctx.publishingBooks;
  const groups = ctx.publishingWorkingGroups;
  const sponsoredAgents = (owner: string) => ctx.get('publishingAgentAccess')?.sponsoredAgents(owner) ?? [];

  async function requireEditor(db: PoolClient, owner: string, group: string) {
    const { rows: [actor] } = await db.query<Actor>('SELECT id,email,administrator FROM tree_users WHERE id=$1 FOR SHARE', [owner]);
    if (!actor) throw unavailable();
    if (!actor.administrator) await db.query('SELECT role FROM tree_members WHERE user_id=$1 AND group_id=$2 FOR SHARE', [owner, group]);
    await groups.requireRole(db, actor, group, 'editor');
    return actor;
  }

  async function load(db: PoolClient, principal: Principal, draft: string, write = false) {
    const agent = isAgent(principal) ? principal : undefined;
    const owner = isAgent(principal) ? principal.sponsor : principal.id;
    const { rows: [row] } = await db.query<DraftRow>(`SELECT * FROM publishing_book_drafts
      WHERE id=$1 AND owner_id=$2 FOR ${write ? 'UPDATE' : 'SHARE'}`, [recordId(draft), owner]);
    if (!row) throw unavailable();
    const actor = await requireEditor(db, owner, row.group_id);
    let evidence = !agent;
    if (agent) {
      const { rows: [grant] } = await db.query<DraftGrant>(`SELECT * FROM publishing_book_draft_grants
        WHERE draft_id=$1 AND agent_subject=$2 AND agent_client=$3`, [row.id, agent.subject, agent.client]);
      if (!grant) throw scopeRequired();
      if (grant.revoked_at) throw new PublishingAgentProblem('grant_revoked', 'This draft grant has been revoked.');
      if (grant.expires_at <= new Date()) throw new PublishingAgentProblem('grant_expired', 'This draft grant has expired.');
      evidence = grant.evidence;
    }
    return { row, actor, evidence };
  }

  async function create(actor: Actor, group: string, book?: string, base?: string) {
    recordId(group);
    if (Boolean(book) !== Boolean(base)) throw new PublishingError(400, 'Choose an exact base edition when revising.');
    return inTransaction(pool, async db => {
      await requireEditor(db, actor.id, group);
      let outline: BookOutline = { title: 'Untitled book', chapters: [] };
      let baseNumber: number | null = null;
      let related: string | null = null;
      if (book && base) {
        const [edition] = await books.pinnedEditions(db, group, [base]);
        if (!edition || edition.book_id !== book) throw unavailable();
        outline = outlineFromEdition(edition.title, edition.markdown);
        const { rows: [previous] } = await db.query<{ outline: BookOutline }>(`SELECT outline FROM publishing_book_drafts
          WHERE owner_id=$1 AND group_id=$2 AND saved->>'edition'=$3 LIMIT 1`, [actor.id, group, edition.id]);
        if (previous) {
          const notes = new Map(previous.outline.chapters.flatMap(chapter => chapter.sections.map(section => [section.id, section.notes])));
          for (const chapter of outline.chapters) {
            for (const section of chapter.sections) section.notes = notes.get(section.id) ?? '';
          }
        }
        baseNumber = edition.number;
        related = edition.related;
      }
      const { rows: [draft] } = await db.query<{ id: string }>(`INSERT INTO publishing_book_drafts
        (id,owner_id,group_id,book_id,base_id,base_number,related_id,outline)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT (owner_id,group_id,book_id,base_id) WHERE book_id IS NOT NULL AND saved IS NULL
          DO UPDATE SET id=publishing_book_drafts.id
        RETURNING id`, [randomUUID(), actor.id, group, book ?? null, base ?? null, baseNumber, related, outline]);
      return draft!.id;
    });
  }

  async function listOwned(actor: Actor, group: string) {
    await groups.requireRole(pool, actor, group, 'editor');
    const { rows } = await pool.query<{ id: string; title: string; saved: DraftEdition | null }>(`
      SELECT id, outline->>'title' AS title, saved FROM publishing_book_drafts WHERE owner_id=$1 AND group_id=$2
      ORDER BY (saved IS NULL) DESC, updated_at DESC,id`, [actor.id, group]);
    return rows;
  }

  async function recentOwned(actor: Actor, editableGroups: string[]) {
    if (!editableGroups.length) return [];
    const { rows } = await pool.query<{ id: string; title: string; group_id: string }>(`
      SELECT id, group_id, outline->>'title' AS title FROM publishing_book_drafts
      WHERE owner_id=$1 AND group_id=ANY($2::uuid[]) AND saved IS NULL
      ORDER BY updated_at DESC,id LIMIT 5`, [actor.id, editableGroups]);
    return rows;
  }

  async function listGranted(agent: PublishingAgent) {
    const { rows } = await pool.query<{ draft: string; group: string; title: string; revision: number; expiresAt: Date }>(`
      SELECT d.id AS draft,d.group_id AS "group",d.outline->>'title' AS title,d.revision,g.expires_at AS "expiresAt"
      FROM publishing_book_drafts d JOIN publishing_book_draft_grants g ON g.draft_id=d.id
      JOIN tree_users u ON u.id=d.owner_id
      JOIN tree_groups t ON t.id=d.group_id AND t.workspace_id=$4
      WHERE d.owner_id=$1 AND g.agent_subject=$2 AND g.agent_client=$3 AND g.revoked_at IS NULL AND g.expires_at>now()
        AND (u.administrator OR EXISTS (SELECT 1 FROM tree_members m WHERE m.group_id=d.group_id AND m.user_id=u.id
          AND m.role IN ('editor','publisher')))
      ORDER BY d.updated_at DESC,d.id`, [agent.sponsor, agent.subject, agent.client, standaloneWorkspaceId]);
    return { items: rows.map(row => ({ ...row, expiresAt: row.expiresAt.toISOString() })) };
  }

  const read = (principal: Principal, draft: string) => inTransaction(pool, async db => draftDetails((await load(db, principal, draft)).row));

  function placements(outline: BookOutline) {
    const sections = outline.chapters.flatMap(chapter => chapter.sections).sort((left, right) => left.id.localeCompare(right.id));
    return sections.flatMap(section => evidencePlacements(section.markdown).map(item => ({ ...item, section: section.id })));
  }

  async function writeOutline(db: PoolClient, row: DraftRow, revision: number, input: unknown, evidence: boolean) {
    if (row.saved || (row.revision !== revision && row.revision !== revision + 1)) throw changed();
    const outline = validateBookOutline(input);
    if (digestJson(row.outline) === digestJson(outline)) return draftDetails(row);
    if (row.revision !== revision) throw changed();
    if (!evidence && digestJson(placements(row.outline)) !== digestJson(placements(outline))) {
      throw new PublishingAgentProblem('scope_required', 'The owner must allow evidence access to change files or citations.');
    }
    await ctx.get('publishingEvidence')?.validate(db, row.group_id, outline);
    const { rows: [next] } = await db.query<DraftRow>(`UPDATE publishing_book_drafts
      SET outline=$2,revision=revision+1,updated_at=now() WHERE id=$1 RETURNING *`, [row.id, outline]);
    return draftDetails(next!);
  }

  async function change(principal: Principal, draft: string, revision: number, input: unknown) {
    return inTransaction(pool, async db => {
      const { row, evidence } = await load(db, principal, draft, true);
      return writeOutline(db, row, revision, input, evidence);
    });
  }

  function withEvidence<T>(agent: PublishingAgent, draft: string, write: boolean,
    work: (db: PoolClient, row: DraftRow) => Promise<T>) {
    return inTransaction(pool, async db => {
      const { row, evidence } = await load(db, agent, draft, write);
      if (!evidence) throw new PublishingAgentProblem('scope_required', 'The owner must allow evidence access for this draft.');
      if (write && row.saved) throw changed();
      return work(db, row);
    });
  }

  function changeEvidence(agent: PublishingAgent, draft: string, input: EvidenceFields) {
    return withEvidence(agent, draft, true, async (db, row) => {
      const revision = Number(input.revision);
      if (revision !== row.revision) throw changed();
      const outline = structuredClone(row.outline);
      const section = outline.chapters.flatMap(chapter => chapter.sections).find(section => section.id === input.section);
      if (!section) throw unavailableEvidence();
      const action = input.action;
      if (action === 'insert') {
        const marker = writeEvidenceLink(normalizePlacement(input.item, randomUUID()));
        if (typeof input.after === 'string' && input.after) {
          const first = section.markdown.indexOf(input.after);
          if (first < 0 || section.markdown.indexOf(input.after, first + 1) !== -1) throw invalidEvidence('Choose a unique passage in the section.');
          const end = first + input.after.length;
          const updated = section.markdown.slice(0, end) + ' ' + marker + section.markdown.slice(end);
          if (evidencePlacements(updated).length !== evidencePlacements(section.markdown).length + 1) {
            throw invalidEvidence('Choose text outside an existing link or code example.');
          }
          section.markdown = updated;
        } else section.markdown = [section.markdown.trimEnd(), marker].filter(Boolean).join('\n\n');
      } else {
        const target = evidencePlacements(section.markdown).find(item => item.id === input.placement);
        if (!target) throw unavailableEvidence();
        let marker = '';
        if (action === 'edit' || action === 'replace') {
          const next = normalizePlacement(input.item, target.id);
          if (!!next.sourceRevision !== !!target.sourceRevision || (action === 'edit' &&
            (next.revision !== target.revision || next.sourceRevision !== target.sourceRevision))) throw invalidEvidence();
          marker = writeEvidenceLink(next);
        } else if (action !== 'remove') throw invalidEvidence();
        const updated = replaceEvidenceMarker(section.markdown, target.id, marker);
        if (updated === undefined) throw unavailableEvidence();
        section.markdown = updated;
      }
      return writeOutline(db, row, revision, outline, true);
    });
  }

  function preview(principal: Principal, draft: string, revision: number) {
    return inTransaction(pool, async db => {
      const { row } = await load(db, principal, draft);
      if (row.revision !== revision) throw changed();
      return { draft: row.id, revision: row.revision, title: row.outline.title, markdown: outlineMarkdown(row.outline) };
    });
  }

  function finish(principal: Principal, draft: string, revision: number) {
    return inTransaction(pool, async db => {
      const { row, actor } = await load(db, principal, draft, true);
      if (row.revision !== revision) throw changed();
      if (row.saved) return row.saved;
      if (!row.outline.chapters.some(chapter => chapter.sections.some(section => section.markdown.trim()))) {
        throw new PublishingError(422, 'Write at least one section before saving an edition.');
      }
      const evidence = ctx.get('publishingEvidence');
      await evidence?.validate(db, row.group_id, row.outline);
      const result = await books.writeEdition(db, actor, {
        title: row.outline.title, markdown: outlineMarkdown(row.outline), group: row.group_id,
        book: row.book_id ?? undefined, base: row.base_id ?? undefined, related: row.related_id ?? undefined,
      });
      const exact = { ...result, path: workspaceEditionPath(result.book, result.edition) };
      await evidence?.recordUses(db, row.group_id, row.outline, result.book, result.edition);
      await db.query('UPDATE publishing_book_drafts SET saved=$2,updated_at=now() WHERE id=$1', [row.id, exact]);
      return exact;
    });
  }

  function agents(actor: Actor, draft: string) {
    return inTransaction(pool, async db => {
      const { row } = await load(db, actor, draft);
      const { rows } = await db.query<DraftGrant>('SELECT * FROM publishing_book_draft_grants WHERE draft_id=$1', [row.id]);
      return sponsoredAgents(actor.id).map(({ subject, name, client }): DraftAgent => {
        const grant = rows.find(item => item.agent_subject === subject && item.agent_client === client && !item.revoked_at && item.expires_at > new Date());
        return { subject, name, ...(grant && { expiresAt: grant.expires_at.toISOString(), evidence: grant.evidence }) };
      });
    });
  }

  function setGrant(actor: Actor, draft: string, subject: string, grant: boolean, evidence = false) {
    return inTransaction(pool, async db => {
      const { row } = await load(db, actor, draft, true);
      const agent = sponsoredAgents(actor.id).find(item => item.subject === subject);
      if (!agent) throw unavailable();
      if (grant) {
        if (row.saved) throw changed();
        const { rows: [result] } = await db.query<{ expires_at: Date }>(`INSERT INTO publishing_book_draft_grants
          (draft_id,agent_subject,agent_client,expires_at,evidence) VALUES ($1,$2,$3,now()+interval '24 hours',$4)
          ON CONFLICT (draft_id,agent_subject) DO UPDATE SET agent_client=excluded.agent_client,
            expires_at=excluded.expires_at,evidence=excluded.evidence,revoked_at=NULL RETURNING expires_at`, [row.id, subject, agent.client, evidence]);
        return { subject, name: agent.name, expiresAt: result!.expires_at.toISOString(), evidence };
      }
      await db.query(`UPDATE publishing_book_draft_grants SET revoked_at=now()
        WHERE draft_id=$1 AND agent_subject=$2 AND revoked_at IS NULL`, [row.id, subject]);
      return { subject, name: agent.name };
    });
  }

  return { create, listOwned, recentOwned, listGranted, read, change, preview, finish, agents, setGrant, withEvidence, changeEvidence };
}

declare module 'cordis' {
  interface Context { publishingDrafts: ReturnType<typeof publishingDrafts>; }
}

function enrolled(actor: PublishingAgent | null, channel: 'api' | 'mcp') {
  if (actor?.kind !== 'agent' || channel !== 'mcp') throw scopeRequired();
  return actor;
}

export default definePlugin({
  catalogScoped: true,
  provides: ['publishingDrafts'],
  inject: ['publishingDatabase', 'publishingBooks', 'publishingWorkingGroups'],
  appendedMigrations: ['../../../config/postgres/migrations/022_publishing_book_drafts.sql', '../../../config/postgres/migrations/024_publishing_draft_evidence_access.sql'],
  operations: defineOperations<PublishingAgent>()(ctx => ctx.publishingDrafts, {
    listBookDrafts: service => (_input, actor, channel) => service.listGranted(enrolled(actor, channel)),
    getBookDraft: service => ({ path }, actor, channel) => service.read(enrolled(actor, channel), String(path.draft)),
    saveBookDraft: service => ({ path, body }, actor, channel) => service.change(
      enrolled(actor, channel), String(path.draft), Number((body as { revision: number }).revision), (body as { outline: unknown }).outline),
    previewBookDraft: service => ({ path, query }, actor, channel) => service.preview(
      enrolled(actor, channel), String(path.draft), Number(query.revision)),
    saveBookDraftEdition: service => ({ path, body }, actor, channel) => service.finish(
      enrolled(actor, channel), String(path.draft), Number((body as { revision: number }).revision)),
  }),
  apply(ctx) { ctx.provide('publishingDrafts', publishingDrafts(ctx)); },
});
