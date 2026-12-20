import { randomUUID } from 'node:crypto';
import type { PoolClient, QueryResultRow } from 'pg';
import { editionComparison } from './editions.ts';

type Database = Pick<PoolClient, 'query'>;
export type DocumentVisibility = 'organization' | 'team';
export type DocumentScope = { workspaceId: string; teams: readonly string[] };
export type EditionRow<Book, Edition> = {
  book: Book;
  edition: Edition | null;
  effective_at: Date | null;
  effective_by_cutoff: boolean;
  governs_at_cutoff: boolean;
};

export async function readEditionRows<Book, Edition>(db: Database, scope: DocumentScope, cutoff: Date | string) {
  const { rows } = await db.query<EditionRow<Book, Edition>>(`
    SELECT to_jsonb(b) AS book, to_jsonb(e) AS edition, a.effective_at,
      a.effective_at <= $3::timestamptz AS effective_by_cutoff,
      a.effective_at = max(a.effective_at) FILTER (WHERE a.effective_at <= $3::timestamptz)
        OVER (PARTITION BY b.id) AS governs_at_cutoff
    FROM documents b
    LEFT JOIN document_editions e ON e.document_id = b.id
    LEFT JOIN effective_editions a ON a.version_id = e.id
    WHERE b.workspace_id = $1 AND (b.visibility = 'organization' OR b.team_id = ANY($2::text[]))
    ORDER BY b.id, e.number DESC
  `, [scope.workspaceId, scope.teams, cutoff]);
  return rows;
}

export function editionHistory<Edition extends { id: string }>() {
  const editions = new Map<string, Edition[]>();
  const effectiveIds = new Set<string>();
  const governing = new Map<string, Edition>();
  const history = (id: string) => editions.get(id) ?? [];
  return {
    record(id: string, edition: Edition, byCutoff: boolean, governs: boolean) {
      const versions = history(id);
      versions.push(edition);
      editions.set(id, versions);
      if (byCutoff) {
        effectiveIds.add(edition.id);
        if (governs) governing.set(id, edition);
      }
    },
    history,
    exact: (id: string, versionId: string) => history(id).find(item => item.id === versionId),
    effective: (id: string) => governing.get(id),
    effectiveHistory: (id: string) => history(id).filter(item => effectiveIds.has(item.id)),
  };
}

/** Index the versions admitted by the installation's document and edition policies. */
export function indexDocumentVersions<Book extends { id: string }, Stored, Edition extends { id: string }>(
  rows: readonly EditionRow<Book, Stored>[],
  policy: {
    allowBook(book: Book): boolean;
    projectEdition(row: EditionRow<Book, Stored> & { edition: Stored }): Edition | undefined;
  },
) {
  const books = new Map<string, Book>();
  const versions = editionHistory<Edition>();
  for (const row of rows) {
    if (!policy.allowBook(row.book)) continue;
    books.set(row.book.id, row.book);
    if (!row.edition) continue;
    const edition = policy.projectEdition({ ...row, edition: row.edition });
    if (edition) versions.record(row.book.id, edition, row.effective_by_cutoff, row.governs_at_cutoff);
  }
  return { books, ...versions };
}

export function pageDocumentVersions<Edition extends { number: number }>(
  history: readonly Edition[], limit: number, after: number,
) {
  const available = history.filter(edition => edition.number < after);
  const items = available.slice(0, limit);
  return { items, nextNumber: available.length > limit ? items.at(-1)?.number : undefined };
}

export function readVersionComparison<Edition extends { parent_version_id: string | null }>(
  exact: (id: string) => Edition | undefined, candidate: string, base?: string,
) {
  return editionComparison(exact(candidate), edition => base ?? edition.parent_version_id, exact);
}

export async function listStoredEditions<Edition extends QueryResultRow>(db: Database, documentId: string) {
  const { rows } = await db.query<Edition>(
    'SELECT * FROM document_editions WHERE document_id = $1 ORDER BY number DESC', [documentId]);
  return rows;
}

export async function readHeadEditionId(db: Database, documentId: string) {
  const { rows: [head] } = await db.query<{ id: string }>(
    'SELECT id FROM document_editions WHERE document_id = $1 ORDER BY number DESC LIMIT 1', [documentId]);
  return head?.id;
}

export async function readStoredEdition<Edition extends QueryResultRow>(db: Database, documentId: string, versionId: string) {
  const { rows: [edition] } = await db.query<Edition>(
    'SELECT * FROM document_editions WHERE document_id = $1 AND id = $2', [documentId, versionId]);
  return edition;
}

export function insertDocument(db: Database, input: {
  id: string; workspaceId: string; kind: string; title: string; teamId?: string | null; visibility: DocumentVisibility;
}) {
  const { id, workspaceId, kind, title, teamId, visibility } = input;
  return db.query(`INSERT INTO documents (id, workspace_id, document_type, title, team_id, visibility)
    VALUES ($1,$2,$3,$4,$5,$6)`, [id, workspaceId, kind, title, teamId ?? null, visibility]);
}

export async function lockDocument(db: Database, scope: DocumentScope, id: string) {
  const { rows: [row] } = await db.query<{ team_id: string | null; visibility: DocumentVisibility }>(`
    SELECT team_id, visibility FROM documents
    WHERE id = $1 AND workspace_id = $2 AND (visibility = 'organization' OR team_id = ANY($3::text[]))
    FOR UPDATE`, [id, scope.workspaceId, scope.teams]);
  return row;
}

export async function insertEdition<Row extends QueryResultRow>(db: Database, input: {
  id: string; documentId: string; base?: string | null; authorId: string | null; now: Date; content: object;
}) {
  const { id, documentId, base, authorId, now, content } = input;
  const { rows: [entry] } = await db.query<Row>(`
    INSERT INTO document_editions (id, document_id, number, parent_version_id, author_id, created_at, content)
      SELECT $1, $2, COALESCE(MAX(number), 0) + 1, $3, $4, $5, $6 FROM document_editions WHERE document_id = $2
    RETURNING *`, [id, documentId, base ?? null, authorId, now, content]);
  return entry;
}

export async function importEdition(db: Database, input: {
  documentId: string; workspaceId: string; kind: string; title: string; teamId?: string;
  versionId: string; number: number; parentId?: string; authorId: string; createdAt: string; content: object;
}) {
  await db.query(`INSERT INTO documents (id, workspace_id, document_type, title, team_id, visibility)
    VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING`,
  [input.documentId, input.workspaceId, input.kind, input.title, input.teamId ?? null, input.teamId ? 'team' : 'organization']);
  await db.query(`INSERT INTO document_editions (id, document_id, number, parent_version_id, author_id, created_at, content)
    VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING`,
  [input.versionId, input.documentId, input.number, input.parentId ?? null, input.authorId, input.createdAt, input.content]);
  await db.query(`INSERT INTO effective_editions (document_id, version_id, effective_at)
    VALUES ($1,$2,$3) ON CONFLICT (version_id) DO NOTHING`, [input.documentId, input.versionId, input.createdAt]);
}

export function recordEffectiveEdition(db: Database, input: {
  documentId: string; versionId: string; effectiveAt: Date;
}) {
  return db.query('INSERT INTO effective_editions (document_id, version_id, effective_at) VALUES ($1,$2,$3)',
    [input.documentId, input.versionId, input.effectiveAt]);
}

export async function lockWorkspaceDocument(db: Database, workspace: string, id: string) {
  const result = await db.query('SELECT id FROM documents WHERE id=$1 AND workspace_id=$2 FOR UPDATE', [id, workspace]);
  return Boolean(result.rowCount);
}

/** Hold the edition history stable while the caller records an observation against it. */
export async function shareWorkspaceDocument(db: Database, workspace: string, id: string) {
  const result = await db.query('SELECT id FROM documents WHERE id=$1 AND workspace_id=$2 FOR SHARE', [id, workspace]);
  return Boolean(result.rowCount);
}

export function lockDocuments(db: Database, ids: readonly string[]) {
  return db.query('SELECT id FROM documents WHERE id=ANY($1::text[]) ORDER BY id COLLATE "C" FOR UPDATE', [ids]);
}

export async function hasFutureEffectiveEdition(db: Database, document: string, at: Date) {
  const result = await db.query('SELECT 1 FROM effective_editions WHERE document_id=$1 AND effective_at>$2', [document, at]);
  return Boolean(result.rowCount);
}

export function shareEditionForReview(db: Database, document: string, edition: string, participants: boolean) {
  return db.query(`UPDATE document_editions SET review_visible=true, participant_visible=participant_visible OR $3
    WHERE document_id=$1 AND id=$2`, [document, edition, participants]);
}

type EditionInput = Parameters<typeof insertEdition>[1];

/** Revision policies select the base and prepare product content inside the caller's transaction. */
export async function saveDocumentVersion<Row extends QueryResultRow>(transaction: PoolClient, request: {
  documentId: string;
  baseVersionId: string | null;
  currentVersionId: string | null;
  invalidBase(current: string | null): Error;
  prepare(): Omit<EditionInput, 'id' | 'documentId' | 'base'> | Promise<Omit<EditionInput, 'id' | 'documentId' | 'base'>>;
  idPrefix?: string;
}) {
  if (request.currentVersionId !== request.baseVersionId) throw request.invalidBase(request.currentVersionId);
  const prepared = await request.prepare();
  return insertEdition<Row>(transaction, {
    ...prepared, id: (request.idPrefix ?? '') + randomUUID(), documentId: request.documentId, base: request.baseVersionId,
  });
}

export const documentVersions = {
  insertDocument, importEdition, lockDocument, lockWorkspaceDocument, shareWorkspaceDocument, lockDocuments, hasFutureEffectiveEdition,
  shareEditionForReview,
  readEditionRows, indexDocumentVersions, pageDocumentVersions, readVersionComparison,
  listStoredEditions, readHeadEditionId, readStoredEdition, insertEdition, saveDocumentVersion, recordEffectiveEdition,
};

export type DocumentVersions = typeof documentVersions;
