import type { Pool, PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { titlePositionOrder } from '../../knowledge/src/scoped-query.ts';
import type { ArtifactStore } from '../../knowledge/src/artifacts.ts';
import { markdownHeaders } from '../../knowledge/src/editions.ts';

export async function* readSnapshot<Value>(pool: Pool, select: (client: PoolClient) => Promise<Value>) {
  const client = await pool.connect();
  let transactionError: Error | undefined;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    yield { client, selection: await select(client) };
  } finally {
    try { await client.query('ROLLBACK'); }
    catch (error) { transactionError = error instanceof Error ? error : new Error(String(error)); }
    finally { client.release(transactionError); }
  }
}

export async function streamMarkdown(chunks: AsyncGenerator<string>) {
  // Establish the read snapshot before sending HTTP headers.
  const first = await chunks.next();
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (first.done) controller.close();
      else controller.enqueue(encoder.encode(first.value));
    },
    async pull(controller) {
      const next = await chunks.next();
      if (next.done) controller.close();
      else controller.enqueue(encoder.encode(next.value));
    },
    async cancel() { await chunks.return(undefined); },
  });
  return new Response(body, { headers: markdownHeaders() });
}


type MarkdownArtifact = { filename: string; sha256: string };
type ExportQuery = Pick<PoolClient, 'query'>;

export async function findMarkdownArtifact<Receipt, Edition>(db: ExportQuery, workspace: string, id: string) {
  const { rows: [record] } = await db.query<{ receipt: Receipt; editions: Edition[] }>(
    'SELECT receipt, editions FROM knowledge_exports WHERE id=$1 AND workspace_id=$2', [id, workspace]);
  return record;
}

export async function saveMarkdownArtifact<Receipt extends MarkdownArtifact, Edition>(
  db: ExportQuery, artifacts: ArtifactStore, workspace: string, id: string, editions: Edition[],
  body: Iterable<string> | AsyncIterable<string>, receiptFor: (sha256: string) => Receipt,
) {
  const receipt = receiptFor(await artifacts.write(id, body));
  await db.query('INSERT INTO knowledge_exports (id, workspace_id, receipt, editions) VALUES ($1,$2,$3,$4::jsonb)',
    [id, workspace, receipt, JSON.stringify(editions)]);
  return receipt;
}

export async function downloadMarkdownArtifact(artifacts: ArtifactStore, id: string, filename: string) {
  const { size, stream } = await artifacts.download(id);
  return new Response(stream, { headers: markdownHeaders({ filename, size }) });
}

export async function listStoredMarkdownChecksums(db: Pick<PoolClient, 'query'>, workspace: string) {
  const { rows } = await db.query<{ id: string; sha: string }>(
    "SELECT id,receipt->>'sha256' AS sha FROM knowledge_exports WHERE workspace_id=$1 ORDER BY id", [workspace]);
  return rows;
}

export async function readAuthorizedMarkdownArtifact<Receipt, Edition>(
  db: ExportQuery, workspace: string, id: string, allowed: (editions: readonly Edition[]) => Promise<boolean>, unavailable: () => Error,
) {
  const saved = await findMarkdownArtifact<Receipt, Edition>(db, workspace, id);
  if (!saved || !await allowed(saved.editions)) throw unavailable();
  return saved;
}

export function orderExportEditions<Entry extends { documentId: string; title: string }, Selected extends { entry: Entry }>(entries: Selected[]) {
  return entries.sort((a, b) => titlePositionOrder(
    { id: a.entry.documentId, title: a.entry.title }, { id: b.entry.documentId, title: b.entry.title }));
}

export async function saveWorkspaceMarkdown<Receipt extends MarkdownArtifact, Edition>(
  db: ExportQuery, artifacts: ArtifactStore, workspace: string, asOf: Date, prefix: string, editions: Edition[],
  body: Iterable<string> | AsyncIterable<string>,
  receiptFor: (receipt: MarkdownArtifact & { exportId: string; asOf: string; documentCount: number }) => Receipt,
) {
  const exportId = `pack_${randomUUID()}`;
  const cutoff = asOf.toISOString();
  const filename = `${prefix}-knowledge-${cutoff.slice(0, 10)}.md`;
  return saveMarkdownArtifact(db, artifacts, workspace, exportId, editions, body,
    sha256 => receiptFor({ exportId, asOf: cutoff, documentCount: editions.length, filename, sha256 }));
}
