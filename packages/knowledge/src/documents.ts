import { randomUUID } from 'node:crypto';
import type { PoolClient, QueryResultRow } from 'pg';
import { editionComparison } from './editions.ts';
import type { EditionContent } from './edition-content.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';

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

export async function readDocumentSnapshot<Book extends { id: string }, Stored extends { id: string }, Edition extends { id: string }, Evidence>(
  db: Database, scope: DocumentScope, at: Date, cutoff: Date | string,
  policy: {
    readEvidence?(ids: string[]): Promise<ReadonlyMap<string, Evidence>>;
    allowBook?(book: Book): boolean;
    projectEdition(row: EditionRow<Book, Stored> & { edition: Stored }, evidence: Evidence | undefined): Edition | undefined;
    unavailable(): Error;
  },
  readRows: typeof readEditionRows = readEditionRows,
  materialize?: EditionContent['materialize'],
) {
  const rows = await readRows<Book, Stored>(db, scope, cutoff);
  const evidence = await policy.readEvidence?.(rows.flatMap(({ edition }) => edition ? [edition.id] : []));
  const allowBook = (book: Book) => policy.allowBook?.(book) ?? true;
  const projectEdition = (row: EditionRow<Book, Stored> & { edition: Stored }) =>
    policy.projectEdition(row, evidence?.get(row.edition.id));
  const permitted = materialize ? await Promise.all(rows.map(async row => {
    if (row.edition && allowBook(row.book) && projectEdition({ ...row, edition: row.edition })) {
      return { ...row, edition: await materialize(row.edition) };
    }
    return { ...row, edition: null };
  })) : rows;
  const index = indexDocumentVersions(permitted, { allowBook, projectEdition });
  return { at, ...index, book(id: string) {
    const book = index.books.get(id);
    if (!book) throw policy.unavailable();
    return book;
  } };
}

export async function targetsVisible(db: Database, workspace: string, teams: readonly string[], team: string | null, ids: readonly string[]) {
  if (!ids.length) return true;
  const { rowCount } = await db.query(`SELECT id FROM documents WHERE workspace_id = $1 AND id = ANY($2::text[])
    AND ($3::text IS NULL OR team_id = $3) AND (visibility = 'organization' OR team_id = ANY($4::text[]))`,
  [workspace, ids, team, teams]);
  return rowCount === ids.length;
}

export async function effectiveVersionIds(db: Database, documents: readonly string[], cutoff: Date) {
  if (!documents.length) return [];
  const { rows } = await db.query<{ version_id: string }>(`SELECT version_id FROM effective_editions
    WHERE document_id = ANY($1::text[]) AND effective_at <= $2`, [documents, cutoff]);
  return rows.map(row => row.version_id);
}

export async function workspaceDocumentIds(db: Database, workspace: string, ids?: readonly string[]) {
  const { rows } = await db.query<{ id: string }>(`SELECT id FROM documents WHERE workspace_id = $1
    AND ($2::text[] IS NULL OR id = ANY($2::text[]))`, [workspace, ids ?? null]);
  return rows.map(row => row.id);
}

type ScopedEdition<Content> = { id: string; document_id: string; number: number; content: Content;
  team_id: string | null; visibility: DocumentVisibility; effective_at: Date | null };

export async function workspaceEditions<Content>(db: Database, workspace: string, versions: readonly string[]) {
  if (!versions.length) return new Map<string, ScopedEdition<Content>>();
  const { rows } = await db.query<ScopedEdition<Content>>(`SELECT e.id, e.document_id, e.number, e.content, to_jsonb(e)->'content_location' AS content_location, d.team_id, d.visibility, a.effective_at
    FROM document_editions e JOIN documents d ON d.id = e.document_id
    LEFT JOIN effective_editions a ON a.document_id = d.id AND a.version_id = e.id
    WHERE d.workspace_id = $1 AND e.id = ANY($2::text[])`, [workspace, versions]);
  return new Map(rows.map(row => [row.id, row]));
}

export async function scheduledDocumentEditions<Content>(db: Database, workspace: string, documents: readonly string[], at: Date) {
  if (!documents.length) return [];
  const { rows } = await db.query<ScopedEdition<Content> & { effective_at: Date }>(`SELECT e.id, e.document_id, e.number, e.content, to_jsonb(e)->'content_location' AS content_location,
      d.team_id, d.visibility, a.effective_at
    FROM documents d JOIN effective_editions a ON a.document_id = d.id JOIN document_editions e ON e.id = a.version_id
    WHERE d.workspace_id = $1 AND d.id = ANY($2::text[]) AND (a.effective_at > $3 OR a.effective_at = (
      SELECT max(previous.effective_at) FROM effective_editions previous WHERE previous.document_id = d.id AND previous.effective_at <= $3))
    ORDER BY a.effective_at, e.id`, [workspace, documents, at]);
  return rows;
}

export async function authoredEditionsPresent(db: Database, workspace: string, participants: readonly string[]) {
  const { rowCount } = await db.query(`SELECT 1 FROM document_editions e JOIN documents d ON d.id = e.document_id
    WHERE d.workspace_id = $1 AND e.author_id = ANY($2::text[]) LIMIT 1`, [workspace, participants]);
  return Boolean(rowCount);
}

export function selectEffectiveEditions<Book, Edition>(
  snapshot: { books: ReadonlyMap<string, Book>; book(id: string): Book; effective(id: string): Edition | undefined },
  requested: readonly string[] | undefined, missing: () => Error, requireBook = false,
) {
  return (requested ?? [...snapshot.books.keys()]).flatMap(id => {
    const book = requireBook ? snapshot.book(id) : undefined;
    const edition = snapshot.effective(id);
    if (edition) return [{ book: book ?? snapshot.book(id), edition }];
    if (requested) throw missing();
    return [];
  });
}

export function exactEditionsVisible(snapshot: { exact(documentId: string, versionId: string): unknown },
  pins: readonly { documentId: string; versionId: string }[],
) {
  return pins.every(({ documentId, versionId }) => Boolean(snapshot.exact(documentId, versionId)));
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
}, prepare?: (db: Database, documentId: string, versionId: string, content: object) =>
  Promise<{ metadata: object; persist(db: Database): Promise<void> }>) {
  await db.query(`INSERT INTO documents (id, workspace_id, document_type, title, team_id, visibility)
    VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING`,
  [input.documentId, input.workspaceId, input.kind, input.title, input.teamId ?? null, input.teamId ? 'team' : 'organization']);
  const prepared = await prepare?.(db, input.documentId, input.versionId, input.content);
  const inserted = await db.query(`INSERT INTO document_editions (id, document_id, number, parent_version_id, author_id, created_at, content)
    VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING`,
  [input.versionId, input.documentId, input.number, input.parentId ?? null, input.authorId, input.createdAt, prepared?.metadata ?? input.content]);
  if (inserted.rowCount) await prepared?.persist(db);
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
}, write: typeof insertEdition = insertEdition) {
  if (request.currentVersionId !== request.baseVersionId) throw request.invalidBase(request.currentVersionId);
  const prepared = await request.prepare();
  return write<Row>(transaction, {
    ...prepared, id: (request.idPrefix ?? '') + randomUUID(), documentId: request.documentId, base: request.baseVersionId,
  });
}

export const documentVersions = {
  insertDocument, importEdition, lockDocument, lockWorkspaceDocument, shareWorkspaceDocument, lockDocuments, hasFutureEffectiveEdition,
  shareEditionForReview,
  readEditionRows, readDocumentSnapshot, selectEffectiveEditions, exactEditionsVisible, targetsVisible, effectiveVersionIds, workspaceDocumentIds, workspaceEditions, scheduledDocumentEditions, authoredEditionsPresent, indexDocumentVersions, pageDocumentVersions, readVersionComparison,
  listStoredEditions, readHeadEditionId, readStoredEdition, insertEdition, saveDocumentVersion, recordEffectiveEdition,
  async openedEdition<Row extends QueryResultRow>(row: Row): Promise<Row> {
    const { content_location: pointer, ...rest } = row;
    if (pointer) throw new PublishingError(503, 'The configured provider cannot read committed TreeDX edition content.');
    return rest as unknown as Row;
  },
  async retainArchivedEdition(_db: Database, _id: string): Promise<void> {},
};

export type DocumentVersions = typeof documentVersions;
