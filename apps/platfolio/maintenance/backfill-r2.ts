import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { TreeDxClient } from '@fractalsynapse/treedx';
import { Pool } from 'pg';
import { z } from 'zod';
import type { KnowledgePublicationInput, KnowledgeStorage } from '../plugin/catalog.ts';
import { prepareCatalogSchema, requireR2Exports } from '../plugin/migrations.ts';
import { catalogTransaction, indexKnowledgeEditions } from '../plugin/postgres.ts';
import { collectionProjection } from '../plugin/projection.ts';
import { r2KnowledgeStorage } from '../plugin/r2.ts';

const legacyLocation = z.strictObject({
  repositoryId: z.string().min(1),
  commitSha: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
});
type LegacyLocation = z.infer<typeof legacyLocation>;

const r2Location = z.strictObject({ backend: z.literal('r2'), key: z.string().min(1) });
const schemaName = z.string().regex(/^catalog_[a-f0-9]{40}$/);
const configSchema = z.strictObject({
  installationId: z.string().min(1),
  schema: schemaName,
  databaseUrl: z.url().refine(value => ['postgres:', 'postgresql:'].includes(new URL(value).protocol)),
  r2: z.strictObject({
    'r2-endpoint': z.string().min(1),
    'r2-bucket': z.string().min(1),
    'r2-access-key-id': z.string().min(1),
    'r2-secret-access-key': z.string().min(1),
  }),
  treeDx: z.strictObject({ origin: z.url(), token: z.string().min(1) }).optional(),
});

type RetainedExport = {
  id: string; listingId: string; releaseId: string; input: KnowledgePublicationInput; location: unknown;
};

export async function backfillKnowledgeExports(pool: Pool, storage: KnowledgeStorage,
  readLegacy: (location: LegacyLocation) => Promise<Buffer>, apply: boolean) {
  if (apply) await prepareCatalogSchema(pool);
  const counts = { legacy: 0, migrated: 0, verified: 0 };
  let after = '';
  for (;;) {
    const { rows } = await pool.query<RetainedExport>(`
      SELECT id, listing_id AS "listingId", release_id AS "releaseId", input, location
      FROM knowledge_publications WHERE location IS NOT NULL AND id>$1 ORDER BY id LIMIT 25`,
    [after]);
    if (rows.length === 0) break;
    for (const row of rows) {
      after = row.id;
      const { listingId, releaseId, input } = row;
      const artifact = { listingId, releaseId, descriptor: input.descriptor };
      const current = r2Location.safeParse(row.location);
      if (current.success) {
        await storage.read({ ...artifact, location: current.data });
        counts.verified++;
        continue;
      }

      const previous = legacyLocation.parse(row.location);
      const xml = await readLegacy(previous);
      const projected = await collectionProjection.project(input, xml);
      if (!projected.ok) throw new Error('Knowledge release ' + releaseId + ' failed verification. ' + projected.reason);
      counts.legacy++;
      if (!apply) continue;

      const location = await storage.stage(artifact, xml);
      await catalogTransaction(pool, async db => {
        const update = await db.query(`UPDATE knowledge_publications SET legacy_tree_location=location, location=$2
          WHERE id=$1 AND location=$3::jsonb`, [row.id, location, previous]);
        if (update.rowCount !== 1) throw new Error('Knowledge release ' + releaseId + ' changed during backfill. Retry after confirming the catalog is paused.');
        await indexKnowledgeEditions(db, releaseId, projected.editions);
      });
      counts.migrated++;
    }
  }
  if (apply) await requireR2Exports(pool);
  return counts;
}

async function readTreeDxExport(client: TreeDxClient, { repositoryId, commitSha }: LegacyLocation) {
  const path = 'collection.xml';
  const response = await client.blobs.read(repositoryId, {
    ref: 'refs/treedx/commits/' + commitSha, path, encoding: 'base64',
  });
  const { blob } = z.object({
    blob: z.object({ path: z.literal(path), encoding: z.literal('base64'), contentBase64: z.string(), byteLength: z.int() }),
  }).parse(response);
  const bytes = Buffer.from(blob.contentBase64, 'base64');
  if (bytes.byteLength !== blob.byteLength || bytes.toString('base64') !== blob.contentBase64) {
    throw new Error('The exact TreeDX export was not returned.');
  }
  return bytes;
}

async function main() {
  const { values: { apply }, positionals } = parseArgs({ options: { apply: { type: 'boolean' } }, allowPositionals: true });
  if (positionals.length !== 1) throw new Error('Pass one private JSON settings file. Use --apply on the paused catalog to write the migration.');
  const input = configSchema.safeParse(JSON.parse(await readFile(positionals[0]!, 'utf8')));
  if (!input.success) throw new Error('Check the Knowledge backfill settings file.');
  const config = input.data;
  const connection = new URL(config.databaseUrl);
  const previousOptions = connection.searchParams.get('options');
  connection.searchParams.set('options', (previousOptions ? previousOptions + ' ' : '') + '-csearch_path=' + config.schema);
  const pool = new Pool({ connectionString: connection.href, max: 2, connectionTimeoutMillis: 5_000 });
  try {
    const { rows: [target] } = await pool.query<{ schema: string | null }>('SELECT current_schema() AS schema');
    if (target?.schema !== config.schema) throw new Error('The selected Platfolio Knowledge catalog schema does not exist.');
    const storage = r2KnowledgeStorage(config.installationId, config.r2);
    const client = config.treeDx && new TreeDxClient({ baseUrl: config.treeDx.origin, token: config.treeDx.token });
    const result = await backfillKnowledgeExports(pool, storage, location => {
      if (!client) throw new Error('Configure the legacy TreeDX read grant to verify or move existing exports.');
      return readTreeDxExport(client, location);
    }, apply ?? false);
    console.log(JSON.stringify({ mode: apply ? 'apply' : 'verify', ...result }));
  } finally {
    await pool.end();
  }
}

if (import.meta.main) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : 'Knowledge R2 backfill failed.');
    process.exitCode = 1;
  });
}
