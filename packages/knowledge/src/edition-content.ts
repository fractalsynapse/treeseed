import type { PoolClient, QueryResultRow } from 'pg';
import { PublishingError } from '../../runtime/src/record-input.ts';
import type { ContentPointer, TreeDxContentStorage } from './treedx-content-storage.ts';

type Database = Pick<PoolClient, 'query'>;
type DocumentLocation = { workspace_id: string; team_id: string | null };

export function editionStageIntent(scope: DocumentLocation, documentId: string, id: string) {
  return JSON.stringify(['edition-content', scope.workspace_id, scope.team_id, documentId, id]);
}

export function editionFiles(content: string, body: string | null) {
  const files = [{ path: 'edition.json', bytes: Buffer.from(content) }];
  if (body !== null) files.push({ path: 'body.md', bytes: Buffer.from(body) });
  return files;
}

type EditionMetadata = QueryResultRow & { id: string; content: object; content_location?: ContentPointer | null };

export function treeDxEditionContent(storage: TreeDxContentStorage, repositoryFor: (location: DocumentLocation) => string) {
  async function stage(db: Database, documentId: string, id: string, content: object) {
    const { rows: [location] } = await db.query<DocumentLocation>('SELECT workspace_id,team_id FROM documents WHERE id=$1', [documentId]);
    if (!location) throw new PublishingError(409, 'The document is unavailable for edition storage.');
    // PostgreSQL canonicalizes its original JSONB content. Use the exact same representation for fresh editions and backfill.
    const { rows: [normalized] } = await db.query<{ content: string; body: string | null }>(`
      SELECT $1::jsonb::text AS content, CASE WHEN jsonb_typeof($1::jsonb->'bodyMarkdown')='string'
        THEN $1::jsonb->>'bodyMarkdown' END AS body`, [JSON.stringify(content)]);
    const files = editionFiles(normalized!.content, normalized!.body);
    const staged = await storage.stage(repositoryFor(location), editionStageIntent(location, documentId, id), files);
    const pointer = staged.find(file => file.path === 'edition.json');
    if (!pointer) throw new PublishingError(503, 'The edition content storage returned no exact locator.');
    const { bodyMarkdown, ...metadata } = content as { bodyMarkdown?: unknown };
    return { pointer, metadata };
  }

  async function record(db: Database, id: string, pointer: ContentPointer) {
    const saved = await db.query(`UPDATE document_editions SET content_location=$2 WHERE id=$1`, [id, pointer]);
    if (saved.rowCount !== 1) throw new PublishingError(409, 'The edition changed before confirming its exact content.');
  }

  async function materialize<Row extends QueryResultRow>(row: Row): Promise<Row> {
    const { content_location: locator, ...rest } = row as unknown as EditionMetadata;
    if (!locator) return rest as unknown as Row;
    const full = JSON.parse((await storage.read(locator)).toString('utf8')) as unknown;
    if (!full || typeof full !== 'object' || Array.isArray(full)) throw new PublishingError(503, 'Stored edition content is invalid.');
    return { ...rest, content: full } as unknown as Row;
  }

  async function retainArchived(db: Database, id: string) {
    const { rows: [row] } = await db.query<{ document_id: string; content: object }>(
      'SELECT document_id,content FROM document_editions WHERE id=$1 AND content_location IS NULL FOR UPDATE', [id]);
    if (!row) return;
    const { pointer, metadata } = await stage(db, row.document_id, id, row.content);
    await db.query('UPDATE document_editions SET content=$2,content_location=$3 WHERE id=$1', [id, metadata, pointer]);
  }

  return { stage, record, materialize, retainArchived };
}

export type EditionContent = ReturnType<typeof treeDxEditionContent>;
