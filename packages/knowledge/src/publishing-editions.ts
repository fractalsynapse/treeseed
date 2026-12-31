import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { definePlugin } from '../../sdk/src/sdk.ts';
import type {} from '../../runtime/src/database.ts';
import type {} from '../../publication/src/policy.ts';
import type {} from './document-versions.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { PublishingError, recordId, titleText } from '../../runtime/src/record-input.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { standaloneWorkspaceId as workspaceId, type WorkingGroups } from '../../workspace/src/working-groups.ts';
import { insertDocument, lockDocument, type DocumentVersions } from './documents.ts';

import type { Edition } from './edition.ts';
export type { Edition } from './edition.ts';
type CollectionBook = { id: string; team_id: string | null };
export type CollectionEdition = { id: string; document_id: string; number: number; content: { title: string; bodyMarkdown: string; related?: string } };
export const editionFromRow = (row: CollectionEdition): Edition => ({
  id: row.id, book_id: row.document_id, number: row.number, title: row.content.title,
  markdown: row.content.bodyMarkdown, related: row.content.related ?? null,
});

export type SaveEdition = {
  title: string; markdown: string; group: string; book?: string; base?: string; related?: string;
};

export type CheckEdition = (actor: Readonly<Actor>, edition: Readonly<SaveEdition>) => void | Promise<void>;

export function publishingEditions(pool: Pool, versions: DocumentVersions, groups: WorkingGroups, checkEdition?: CheckEdition) {
  async function groupEditions(actor: Actor, group: string) {
    await groups.requireRole(pool, actor, group, 'reader');
    const rows = await versions.readEditionRows<CollectionBook, CollectionEdition>(pool, { workspaceId, teams: [group] }, new Date());
    return rows.flatMap(({ edition }) => edition ? [editionFromRow(edition)] : [])
      .sort((left, right) => left.title.localeCompare(right.title) || right.number - left.number);
  }

  async function editions(actor: Actor, book: string) {
    const { rows: [record] } = await pool.query<{ team_id: string }>(
      'SELECT team_id FROM documents WHERE id = $1 AND workspace_id = $2', [recordId(book), workspaceId]);
    if (!record) throw new PublishingError(404, 'Record unavailable.');
    await groups.requireRole(pool, actor, record.team_id, 'reader');
    const history = await versions.listStoredEditions<CollectionEdition>(pool, book);
    return { group: record.team_id, editions: history.map(editionFromRow) };
  }

  async function writeEdition(db: PoolClient, actor: Actor, input: SaveEdition) {
    if (!input.markdown.trim() || input.markdown.length > 2_000_000) throw new PublishingError(400, 'Enter a Markdown document of up to two million characters.');
    await groups.requireRole(db, actor, input.group, 'editor');
    const book = input.book ? recordId(input.book) : randomUUID();
    const scoped = { workspaceId, teams: [input.group] };
    let head: string | null = null;
    const stale = () => new PublishingError(409, 'A newer edition exists. Reopen the book before revising.');
    if (input.book) {
      const target = await lockDocument(db, scoped, book);
      if (target?.team_id !== input.group) throw new PublishingError(404, 'Record unavailable.');
      head = await versions.readHeadEditionId(db, book) ?? null;
      if (!head) throw stale();
    }
    const saved = await versions.saveDocumentVersion<{ id: string; number: number }>(db, {
      documentId: book, baseVersionId: input.book ? input.base ?? null : null, currentVersionId: head, invalidBase: stale,
      async prepare() {
        const related = input.related ? recordId(input.related) : null;
        if (related) {
          const { rowCount } = await db.query(`SELECT e.id FROM document_editions e JOIN documents b ON b.id = e.document_id
            WHERE e.id = $1 AND b.team_id = $2 AND b.workspace_id = $3`, [related, input.group, workspaceId]);
          if (!rowCount) throw new PublishingError(400, 'Choose a linked edition from this working group.');
        }
        const title = titleText(input.title);
        await checkEdition?.({ ...actor }, { ...input, title });
        if (!input.book) await insertDocument(db, { id: book, workspaceId, kind: 'book', title, teamId: input.group, visibility: 'team' });
        return { authorId: actor.id, now: new Date(), content: { title, bodyMarkdown: input.markdown, related } };
      },
    });
    return { book, edition: saved.id, number: saved.number };
  }

  async function saveEdition(actor: Actor, input: SaveEdition) {
    return (await inTransaction(pool, db => writeEdition(db, actor, input))).book;
  }

  async function pinnedEditions(db: Pick<PoolClient, 'query'>, group: string, pins: readonly string[]) {
    const { rows } = await db.query<CollectionEdition>(`SELECT e.id, e.document_id, e.number, e.content, to_jsonb(e)->'content_location' AS content_location
      FROM unnest($1::text[]) WITH ORDINALITY AS p(id, ord)
      JOIN document_editions e ON e.id = p.id JOIN documents b ON b.id = e.document_id
      WHERE b.team_id = $2 AND b.workspace_id = $3 ORDER BY p.ord`, [pins.map(recordId), group, workspaceId]);
    return (await Promise.all(rows.map(row => versions.openedEdition(row)))).map(editionFromRow);
  }

  async function exactEdition(actor: Actor, book: string, edition: string) {
    const { rows: [record] } = await pool.query<{ team_id: string }>(
      'SELECT team_id FROM documents WHERE id=$1 AND workspace_id=$2 AND document_type=$3',
      [recordId(book), workspaceId, 'book']);
    if (!record) throw new PublishingError(404, 'Record unavailable.');
    await groups.requireRole(pool, actor, record.team_id, 'reader');
    const [exact] = await pinnedEditions(pool, record.team_id, [edition]);
    if (!exact || exact.book_id !== book) throw new PublishingError(404, 'Edition unavailable.');
    return exact;
  }

  return { groupEditions, editions, saveEdition, writeEdition, pinnedEditions, exactEdition };
}

export type PublishingBooks = ReturnType<typeof publishingEditions>;

declare module 'cordis' {
  interface Context {
    publishingBooks: PublishingBooks;
  }
}

export default definePlugin({
  provides: ['publishingBooks'],
  inject: ['publishingDatabase','publishingDocumentVersions','publishingWorkingGroups','publishingPolicy'],
  apply(ctx) {
    ctx.provide('publishingBooks', publishingEditions(
      ctx.publishingDatabase, ctx.publishingDocumentVersions, ctx.publishingWorkingGroups,
      ctx.publishingPolicy.checkEdition?.bind(ctx.publishingPolicy)));
  },
});
