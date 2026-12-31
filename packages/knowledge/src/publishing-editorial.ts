import { randomUUID } from 'node:crypto';
import type { Context } from 'cordis';
import type { PoolClient } from 'pg';
import { definePlugin } from '../../sdk/src/sdk.ts';
import { digestJson } from '../../runtime/src/digest.ts';
import { publishingOrigin } from '../../runtime/src/config.ts';
import { pollTask } from '../../runtime/src/poll-task.ts';
import { publishingNotificationSender } from '../../workspace/src/notification-sender.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { PublishingError, recordId } from '../../runtime/src/record-input.ts';
import { PublishingAgentProblem, type PublishingAgent } from '../../access/src/publishing-agent-access.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { queueEditorialEmail, sendEditorialEmail } from '../../workspace/src/publishing-email-notices.ts';
import { renderBookMarkdown } from './reader.ts';
import { workspaceEditionPath } from './publishing-references.ts';
import { editorialPath, type EditorialFindingInput, type EditorialFinding, type EditorialStatus } from './editorial-contract.ts';
import type {} from './publishing-evidence.ts';
import type {} from './publishing-editions.ts';

type Query = Pick<PoolClient, 'query'>;
type Person = { id: string; name: string };
type Locator = { book: string; edition: string };
type Review = {
  revision: number; status: EditorialStatus; reviewer_id: string; requester_id: string; assignment_id: string; note: string;
};
type Candidate = Locator & { group: string; base: string | null; number: number };
type Change = { action: string; revision: number; reviewer: string; agent: string; section: string; quote: string; text: string };
type Task = { book: string; edition: string; title: string; number: number; kind: 'assigned' | 'changes-requested' };

const unavailable = () => new PublishingError(404, 'Editorial review unavailable.');
const stale = () => new PublishingError(409, 'This review changed. Reopen it before continuing.');
const currentReviewer = () => new PublishingError(403, 'Only the assigned reviewer can take this action.');
const invalid = (message: string) => new PublishingError(422, message);
const agentRequired = () => new PublishingAgentProblem('scope_required', 'An active grant for this exact editorial review is required.');

function noteText(value: unknown, required: boolean) {
  if (typeof value !== 'string' || value.length > 4000 || (required && !value.trim())) {
    throw invalid('Enter a note of up to 4,000 characters.');
  }
  return value.trim();
}

function validateFinding(sections: ReadonlyMap<string, string>, input: EditorialFindingInput) {
  const section = sections.get(input.section);
  const quote = input.quote?.trim();
  if (section === undefined || (quote && (quote.length > 1600 || !section.includes(quote)))) {
    throw invalid('Choose a section and quote text exactly as it appears in that section.');
  }
  return { section: input.section, text: noteText(input.text, true), ...(quote && { quote }) };
}

function editorialReviews(ctx: Context) {
  const pool = ctx.publishingDatabase;
  const books = ctx.publishingBooks;
  const groups = ctx.publishingWorkingGroups;
  const evidence = ctx.publishingEvidence;
  const access = () => ctx.get('publishingAgentAccess');

  async function candidate(db: Query, locator: Locator) {
    const { rows: [row] } = await db.query<Candidate>(`SELECT b.id AS book, b.team_id AS "group", e.id AS edition,
      e.parent_version_id AS base, e.number FROM documents b JOIN document_editions e ON e.document_id=b.id
      WHERE b.id=$1 AND e.id=$2 AND b.workspace_id='standalone' AND b.document_type='book' AND b.team_id IS NOT NULL`,
    [recordId(locator.book), recordId(locator.edition)]);
    if (!row) throw unavailable();
    return row;
  }

  async function review(db: Query, edition: string) {
    const { rows } = await db.query<Review>('SELECT * FROM publishing_editorial_reviews WHERE edition_id=$1', [edition]);
    return rows[0];
  }

  async function state(db: PoolClient, locator: Locator) {
    const exact = await candidate(db, locator);
    await db.query('SELECT id FROM document_editions WHERE id=$1 FOR UPDATE', [exact.edition]);
    return { exact, row: await review(db, exact.edition) };
  }

  async function person(db: Query, id: string) {
    const { rows: [row] } = await db.query<Person>(`SELECT id,COALESCE(preferred_display_name,email) AS name
      FROM tree_users WHERE id=$1`, [id]);
    if (!row) throw unavailable();
    return row.name;
  }

  async function roster(db: Query, group: string) {
    return (await db.query<Person>(`SELECT u.id,COALESCE(u.preferred_display_name,u.email) AS name
      FROM tree_users u WHERE EXISTS (SELECT 1 FROM tree_members m WHERE m.group_id=$1 AND m.user_id=u.id)
      ORDER BY name,u.id`, [group])).rows;
  }

  async function canEdit(actor: Actor, db: Query, group: string) {
    try {
      await groups.requireRole(db, actor, group, 'editor');
      return true;
    } catch (error) {
      if (error instanceof PublishingError && error.status === 403) return false;
      throw error;
    }
  }

  async function findings(db: Query, edition: string) {
    const { rows } = await db.query<EditorialFinding & { quote: string | null }>(`SELECT id,section,quote,body AS text,
      author_name AS author,kind FROM publishing_editorial_findings WHERE edition_id=$1 ORDER BY recorded_at,id`, [edition]);
    return rows.map(({ quote, ...entry }) => ({ ...entry, ...(quote && { quote }) }));
  }

  async function snapshots(db: Query, exact: Candidate) {
    const [edition, base] = await books.pinnedEditions(db, exact.group, [exact.edition, ...(exact.base ? [exact.base] : [])]);
    if (!edition || edition.book_id !== exact.book || (exact.base && (!base || base.book_id !== exact.book))) throw unavailable();
    return { edition, baseline: base ?? null };
  }

  async function task(db: Query, exact: Candidate, id: string, recipient: string, kind: Task['kind']) {
    await db.query('INSERT INTO publishing_editorial_tasks (id,edition_id,recipient_id,kind) VALUES ($1,$2,$3,$4)',
      [id, exact.edition, recipient, kind]);
    await queueEditorialEmail(db, id, recipient, exact.book, exact.group);
  }

  async function addFinding(db: Query, edition: string, author: Person, kind: EditorialFinding['kind'], input: EditorialFindingInput) {
    const id = randomUUID();
    await db.query(`INSERT INTO publishing_editorial_findings (id,edition_id,section,quote,body,author_id,author_name,kind)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [id, edition, input.section, input.quote ?? null, input.text, author.id, author.name, kind]);
    return id;
  }

  async function authorizeAgent(db: Query, exact: Candidate, row: Review | undefined, agent: PublishingAgent) {
    if (!row || row.reviewer_id !== agent.sponsor) throw agentRequired();
    const { rows: [grant] } = await db.query<{ expired: boolean; revoked_at: Date | null }>(
      `SELECT expires_at<=now() AS expired,revoked_at FROM publishing_editorial_grants
       WHERE edition_id=$1 AND agent_subject=$2 AND agent_client=$3 AND sponsor_id=$4`,
      [exact.edition, agent.subject, agent.client, agent.sponsor]);
    if (!grant) throw agentRequired();
    if (grant.revoked_at) throw new PublishingAgentProblem('grant_revoked', 'This review grant has been revoked.');
    if (grant.expired) throw new PublishingAgentProblem('grant_expired', 'This review grant has expired.');
    const { rows: [sponsor] } = await db.query<Actor>('SELECT id,email,administrator FROM tree_users WHERE id=$1', [agent.sponsor]);
    if (!sponsor) throw agentRequired();
    try { await groups.requireRole(db, sponsor, exact.group, 'reader'); }
    catch (error) {
      if (error instanceof PublishingError) throw agentRequired();
      throw error;
    }
    return row;
  }

  async function page(actor: Actor, locator: Locator) {
    return inTransaction(pool, async db => {
      const exact = await candidate(db, locator);
      await groups.requireRole(db, actor, exact.group, 'reader');
      const row = await review(db, exact.edition);
      const assigned = row?.reviewer_id === actor.id;
      const editor = await canEdit(actor, db, exact.group);
      if (!editor && !assigned) throw unavailable();
      const { edition, baseline } = await snapshots(db, exact);
      const { rows: [latest] } = await db.query<{ id: string; number: number }>(
        'SELECT id,number FROM document_editions WHERE document_id=$1 ORDER BY number DESC LIMIT 1', [exact.book]);
      const { rows: [group] } = await db.query<{ name: string }>('SELECT name FROM tree_groups WHERE id=$1', [exact.group]);
      if (!group) throw unavailable();
      const previous = baseline && await review(db, baseline.id);
      const people = editor && (!row || row.status === 'pending') ? await roster(db, exact.group) : [];
      const items = row ? await findings(db, exact.edition) : [];
      const reviewer = row ? await person(db, row.reviewer_id) : undefined;
      const { rows: grants } = assigned ? await db.query<{ agent_subject: string; agent_client: string }>(`
        SELECT agent_subject,agent_client FROM publishing_editorial_grants
        WHERE edition_id=$1 AND sponsor_id=$2 AND revoked_at IS NULL AND expires_at>now()`, [exact.edition, actor.id]) : { rows: [] };
      const agents = assigned ? access()?.sponsoredAgents(actor.id).map(agent => ({
        ...agent, granted: grants.some(grant => agent.subject === grant.agent_subject && agent.client === grant.agent_client),
      })) ?? [] : [];
      return { exact, edition, baseline, latest, group, row, items, editor, assigned, people, reviewer, agents,
        previous: previous && { status: previous.status, note: previous.note, reviewer: previous.reviewer_id } };
    });
  }

  async function change(actor: Actor, locator: Locator, input: Change) {
    await inTransaction(pool, async db => {
      const { exact, row } = await state(db, locator);
      await groups.requireRole(db, actor, exact.group, 'reader');
      if (input.revision !== (row?.revision ?? 0)) throw stale();

      if (input.action === 'assign') {
        await groups.requireRole(db, actor, exact.group, 'editor');
        if (row && row.status !== 'pending') throw stale();
        if (!(await roster(db, exact.group)).some(member => member.id === input.reviewer)) {
          throw invalid('Choose a reviewer from this working group.');
        }
        if (row?.reviewer_id === input.reviewer) return;
        const id = randomUUID();
        await db.query(`INSERT INTO publishing_editorial_reviews (edition_id,reviewer_id,requester_id,assignment_id)
          VALUES ($1,$2,$3,$4) ON CONFLICT (edition_id) DO UPDATE SET reviewer_id=EXCLUDED.reviewer_id,
          assignment_id=EXCLUDED.assignment_id,revision=publishing_editorial_reviews.revision+1`,
        [exact.edition, input.reviewer, actor.id, id]);
        await db.query('UPDATE publishing_editorial_grants SET revoked_at=now() WHERE edition_id=$1 AND revoked_at IS NULL', [exact.edition]);
        await task(db, exact, id, input.reviewer, 'assigned');
        return;
      }

      if (!row || row.reviewer_id !== actor.id) throw currentReviewer();
      if (input.action === 'grant' || input.action === 'revoke') {
        const agent = access()?.sponsoredAgents(actor.id).find(agent => agent.subject === input.agent);
        if (!agent) throw invalid('Choose one of your enrolled agents.');
        const scope = [exact.edition, agent.subject, agent.client, actor.id];
        if (input.action === 'revoke') await db.query(`UPDATE publishing_editorial_grants SET revoked_at=now()
          WHERE edition_id=$1 AND agent_subject=$2 AND agent_client=$3 AND sponsor_id=$4 AND revoked_at IS NULL`, scope);
        else await db.query(`INSERT INTO publishing_editorial_grants (edition_id,agent_subject,agent_client,sponsor_id,expires_at)
          VALUES ($1,$2,$3,$4,now()+interval '24 hours') ON CONFLICT (edition_id,agent_subject,agent_client,sponsor_id)
          DO UPDATE SET expires_at=EXCLUDED.expires_at,revoked_at=NULL`, scope);
      } else {
        if (row.status !== 'pending') throw stale();
        const decide = input.action === 'request' || input.action === 'approve';
        if (!decide && input.action !== 'finding') throw invalid('Choose a review action.');
        const note = noteText(input.text, input.action !== 'approve');
        if (!decide || (input.action === 'request' && input.section)) {
          const { edition } = await snapshots(db, exact);
          const finding = validateFinding(renderBookMarkdown(edition.markdown).sections, { section: input.section, text: note, quote: input.quote });
          await addFinding(db, exact.edition, { id: actor.id, name: await person(db, actor.id) }, 'human', finding);
        }
        if (decide) {
          const status = input.action === 'approve' ? 'approved' : 'changes-requested';
          await db.query('UPDATE publishing_editorial_reviews SET status=$2,note=$3,decided_at=now() WHERE edition_id=$1',
            [exact.edition, status, note]);
          if (status === 'changes-requested') await task(db, exact, randomUUID(), row.requester_id, status);
        }
      }
      await db.query('UPDATE publishing_editorial_reviews SET revision=revision+1 WHERE edition_id=$1', [exact.edition]);
    });
  }

  return {
    page, change,
    async status(editions: string[], db: Query = pool) {
      if (!editions.length) return new Map<string, EditorialStatus>();
      const { rows } = await db.query<{ edition_id: string; status: EditorialStatus }>(
        'SELECT edition_id,status FROM publishing_editorial_reviews WHERE edition_id=ANY($1::text[])', [editions]);
      return new Map(rows.map(row => [row.edition_id, row.status]));
    },
    async hasDiscussion(actor: Actor, locator: Locator, group: string) {
      return (await review(pool, locator.edition))?.reviewer_id === actor.id || await canEdit(actor, pool, group);
    },
    async tasks(actor: Actor) {
      const { rows } = await pool.query<Task>(`SELECT task.book,task.edition,task.number,task.kind,
        COALESCE(task.title,b.title) AS title FROM publishing_editorial_active_tasks task
        JOIN documents b ON b.id=task.book WHERE recipient_id=$1 ORDER BY task.recorded_at DESC,task.id LIMIT 100`,
      [actor.id]);
      return rows;
    },
    async agentReview(agent: PublishingAgent, locator: Locator) {
      return inTransaction(pool, async db => {
        const { exact, row } = await state(db, locator);
        const allowed = await authorizeAgent(db, exact, row, agent);
        const { edition, baseline } = await snapshots(db, exact);
        const snapshot = async (item: typeof edition) => ({
          id: item.id, title: item.title, markdown: item.markdown, number: item.number,
          path: workspaceEditionPath(exact.book, item.id), sections: renderBookMarkdown(item.markdown).passages,
          evidence: await evidence.projection(exact.group, item.markdown, undefined, db),
        });
        return { book: exact.book, path: editorialPath(exact.book, exact.edition), status: allowed.status, note: allowed.note,
          candidate: await snapshot(edition), baseline: baseline && await snapshot(baseline),
          reviewer: await person(db, allowed.reviewer_id), findings: await findings(db, exact.edition) };
      });
    },
    async agentFindings(agent: PublishingAgent, locator: Locator, request: string, batch: EditorialFindingInput[]) {
      return inTransaction(pool, async db => {
        const { exact, row } = await state(db, locator);
        await authorizeAgent(db, exact, row, agent);
        const scope = [exact.edition, agent.subject, agent.client, agent.sponsor, recordId(request)];
        const { edition } = await snapshots(db, exact);
        const sections = renderBookMarkdown(edition.markdown).sections;
        const entries = batch.map(item => validateFinding(sections, item));
        const digest = digestJson(entries);
        const { rows: [existing] } = await db.query<{ digest: string; findings: string[] }>(`
          SELECT digest,findings FROM publishing_editorial_receipts
          WHERE edition_id=$1 AND agent_subject=$2 AND agent_client=$3 AND sponsor_id=$4 AND request_id=$5`, scope);
        if (existing) {
          if (existing.digest !== digest) throw new PublishingError(409, 'This request already recorded different findings.');
          return { edition: exact.edition, findings: existing.findings };
        }
        const ids = [];
        for (const entry of entries) ids.push(await addFinding(db, exact.edition, { id: agent.subject, name: agent.name }, 'agent', entry));
        await db.query(`INSERT INTO publishing_editorial_receipts
          (edition_id,agent_subject,agent_client,sponsor_id,request_id,digest,findings) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [...scope, digest, ids]);
        return { edition: exact.edition, findings: ids };
      });
    },
  };
}

declare module 'cordis' { interface Context { publishingEditorial: ReturnType<typeof editorialReviews>; } }

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingDatabase', 'publishingBooks', 'publishingWorkingGroups', 'publishingEvidence'],
  provides: ['publishingEditorial'],
  appendedMigrations: ['../../../config/postgres/migrations/025_publishing_editorial_reviews.sql'],
  apply(ctx) {
    ctx.provide('publishingEditorial', editorialReviews(ctx));
    const origin = publishingOrigin();
    const send = publishingNotificationSender(origin);
    if (send) ctx.effect(() => pollTask(() => sendEditorialEmail(ctx.publishingDatabase, origin, send),
      () => console.error('TreeSeed could not deliver editorial notifications.'), 1000));
  },
});
