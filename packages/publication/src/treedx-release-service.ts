import { parseArgs } from 'node:util';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { installedWorkspace } from '../../workspace/src/workspaces.ts';
import type {} from '../../runtime/src/database.ts';
import type { PoolClient } from 'pg';
import { defineCommands, definePlugin } from '../../sdk/src/sdk.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import type { ContentPointer, TreeDxContentStorage } from '../../knowledge/src/treedx-content-storage.ts';
import type {} from '../../knowledge/src/treedx-content-storage.ts';
import type { PageErrors } from '../../workspace/src/paging.ts';
import { releaseService, type ReleaseService } from './release-service.ts';
import type { PublicationScope, ReleaseRow } from './releases.ts';

type Database = Pick<PoolClient, 'query'>;
const path = 'release.json';
const releaseIntent = (workspace: string, id: string) => JSON.stringify(['release-content', workspace, id]);
const releaseFile = (payload: string) => [{ path, bytes: Buffer.from(payload) }];

function metadata(payload: object) {
  const { markdown, edition, manifest, ...remaining } = payload as Record<string, unknown>;
  const withoutBody = (row: object) => {
    const { bodyMarkdown, markdown, ...rest } = row as Record<string, unknown>;
    return rest;
  };
  return {
    ...remaining,
    ...(edition && typeof edition === 'object' ? { edition: withoutBody(edition) } : {}),
    ...(Array.isArray(manifest) ? { manifest: manifest.map((item: unknown) => item && typeof item === 'object' ? withoutBody(item) : item) } : {}),
  };
}

export function treeDxReleaseService(storage: TreeDxContentStorage, repository: string): ReleaseService {
  const sql = releaseService;
  async function stage(db: Database, workspace: string, id: string, projection: unknown) {
    if (!projection || typeof projection !== 'object' || Array.isArray(projection)) throw new Error('Invalid publication payload');
    const { rows: [immutable] } = await db.query<{ payload: string }>('SELECT $1::jsonb::text AS payload', [JSON.stringify(projection)]);
    const [pointer] = await storage.stage(repository, releaseIntent(workspace, id), releaseFile(immutable!.payload));
    if (!pointer) throw new PublishingError(503, 'The publication content has no exact TreeDX pointer.');
    return { payload: metadata(projection), pointer };
  }

  async function open<Row extends Record<string, unknown>>(row: Row): Promise<Row> {
    const { payload_location, ...rest } = row;
    if (!payload_location) return rest as unknown as Row;
    const bytes = await storage.read(payload_location as ContentPointer);
    const payload: unknown = JSON.parse(bytes.toString('utf8'));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new PublishingError(503, 'Stored release content is invalid.');
    return { ...rest, payload } as unknown as Row;
  }

  return {
    ...sql,
    openedRelease: open,
    async retainArchivedRelease(db, id) {
      const { rows: [row] } = await db.query<{ workspace_id: string; payload: object }>(
        'SELECT workspace_id,payload FROM publications WHERE id=$1 AND payload_location IS NULL FOR UPDATE', [id]);
      if (!row) return;
      const { payload, pointer } = await stage(db, row.workspace_id, id, row.payload);
      await db.query('UPDATE publications SET payload=$2,payload_location=$3 WHERE id=$1', [id, payload, pointer]);
    },
    async saveRelease<Payload>(db: Database, scope: Parameters<ReleaseService['saveRelease']>[1],
      input: Parameters<ReleaseService['saveRelease']>[2] & { projection: Payload }) {
      const { payload, pointer } = await stage(db, scope.workspaceId, input.id, input.projection);
      const saved = await sql.saveRelease(db, scope, { ...input, projection: payload });
      await db.query('UPDATE publications SET payload_location=$2 WHERE id=$1', [input.id, pointer]);
      return { ...saved, payload: input.projection };
    },
    async findRelease<Payload>(...args: Parameters<ReleaseService['findRelease']>) {
      const row = await sql.findRelease<Payload>(...args);
      return row && open(row);
    },
    async findReleaseFromReview<Payload>(...args: Parameters<ReleaseService['findReleaseFromReview']>) {
      const row = await sql.findReleaseFromReview<Payload>(...args);
      return row && open(row);
    },
    async reviewRelease<Payload>(...args: Parameters<ReleaseService['reviewRelease']>) {
      const result = await sql.reviewRelease<Payload>(...args);
      return result.state === 'unpublished' ? result : { ...result, row: await open(result.row) };
    },
    async withdrawRelease<Payload>(...args: Parameters<ReleaseService['withdrawRelease']>) {
      const row = await sql.withdrawRelease<Payload>(...args);
      return row && open(row);
    },
    async findPublicRelease<Payload>(...args: Parameters<ReleaseService['findPublicRelease']>) {
      const row = await sql.findPublicRelease<Payload>(...args);
      return row && open(row);
    },
    async listReleases<Payload>(...args: Parameters<ReleaseService['listReleases']>) {
      return Promise.all((await sql.listReleases<Payload>(...args)).map(open));
    },
    pageReleaseHistory<Payload, Item extends { id: string }>(pool: Parameters<ReleaseService['pageReleaseHistory']>[0],
      actor: PublicationScope, page: { cursor?: string; limit?: number }, errors: PageErrors,
      project: (db: PoolClient, rows: ReleaseRow<Payload>[]) => Promise<Item[]>,
      scope?: { sourceKind?: string; groupIds?: readonly string[] }) {
      return sql.pageReleaseHistory<Payload, Item>(pool, actor, page, errors,
        async (db, rows) => project(db, await Promise.all(rows.map(open))), scope);
    },
    async readReleaseTimeline<Payload>(...args: Parameters<ReleaseService['readReleaseTimeline']>) {
      const rows = await sql.readReleaseTimeline<Payload>(...args);
      return Promise.all(rows.map(row => open(row)));
    },
    async readPublishedMarkdown(db, workspace, id) {
      const row = await sql.findRelease<{ edition?: { bodyMarkdown?: string }; markdown?: string }>(db, workspace, id);
      if (!row) return sql.readPublishedMarkdown(db, workspace, id);
      if (row.withdrawn_at) throw new PublishingError(404, 'Release unavailable.');
      const { payload } = await open(row);
      const markdown = payload.edition?.bodyMarkdown ?? payload.markdown;
      if (typeof markdown !== 'string') throw new PublishingError(503, 'Published edition text is unavailable.');
      return markdown;
    },
  } satisfies ReleaseService;
}

async function transferReleasePage(db: Database, storage: TreeDxContentStorage, repository: string, workspace: string,
  after: string, limit: number, mode: 'stage' | 'verify' | 'cutover' | 'reverse') {
  if ((await installedWorkspace(db))?.id !== workspace) throw new Error('Choose the installed workspace for release backfill.');
  const { rows } = await db.query<{ id: string; payload: string; payload_location: ContentPointer | null }>(`
    SELECT id,payload::text,payload_location FROM publications WHERE workspace_id=$1 AND id COLLATE "C">$2::text COLLATE "C"
    ORDER BY id COLLATE "C" LIMIT $3`, [workspace, after, limit + 1]);
  const releases = rows.slice(0, limit);
  const missing: string[] = [];
  for (const row of releases) {
    if (row.payload_location) {
      if (row.payload_location.repositoryId !== repository) throw new Error('The release belongs to a different TreeDX repository.');
      const bytes = await storage.read(row.payload_location);
      if (mode === 'reverse') await db.query('UPDATE publications SET payload=$2::jsonb,payload_location=NULL WHERE id=$1', [row.id, bytes.toString('utf8')]);
      continue;
    }
    if (mode === 'reverse') continue;
    const store = mode === 'stage' ? storage.stage : storage.verifyStaged;
    const pointers = await store(repository, releaseIntent(workspace, row.id), releaseFile(row.payload));
    const pointer = pointers?.find(item => item.path === path);
    if (!pointer) {
      missing.push(row.id);
      continue;
    }
    if (mode === 'cutover') await db.query('UPDATE publications SET payload=$2,payload_location=$3 WHERE id=$1',
      [row.id, metadata(JSON.parse(row.payload) as object), pointer]);
  }
  return { checked: releases.length, missing, nextAfter: rows.length > limit ? releases.at(-1)!.id : null };
}

export default definePlugin({
  provides: ['publishingReleaseService'],
  inject: ['treeDxContentStorage', 'publishingDatabase'],
  commandRequires: { 'treedx backfill-releases': ['publishingDatabase', 'treeDxContentStorage'] },
  commands: defineCommands((ctx, config) => ({ db: ctx.publishingDatabase, storage: ctx.treeDxContentStorage,
    repository: (config as { repository: string }).repository }), {
    'treedx backfill-releases': ({ db, storage, repository }) => async args => {
      const { values: { workspace, mode, after, limit } } = parseArgs({ args, options: {
        workspace: { type: 'string' }, mode: { type: 'string', default: 'verify' },
        after: { type: 'string', default: '' }, limit: { type: 'string', default: '25' },
      } });
      const size = Number(limit);
      if (!workspace || !Number.isInteger(size) || size < 1 || size > 200 ||
          (mode !== 'stage' && mode !== 'verify' && mode !== 'cutover' && mode !== 'reverse')) {
        throw new Error('Use --workspace <id> [--mode stage|verify|cutover|reverse] [--after <release>] [--limit 1..200].');
      }
      const result = mode === 'cutover' || mode === 'reverse'
        ? await inTransaction(db, async tx => {
          await tx.query('LOCK TABLE publications IN SHARE ROW EXCLUSIVE MODE');
          const page = await transferReleasePage(tx, storage, repository, workspace, after, size, mode);
          if (page.missing.length) throw new Error('Cutover page has unverified releases: ' + page.missing.join(', '));
          return page;
        })
        : await transferReleasePage(db, storage, repository, workspace, after, size, mode);
      console.log(JSON.stringify(result));
      if (result.missing.length) process.exitCode = 1;
    },
  }),
  migrations: ['./../../../config/postgres/migrations/015_treedx_release_content.sql'],
  configSchema: {
    type: 'object', additionalProperties: false, required: ['repository'],
    properties: { repository: { type: 'string', minLength: 1 } },
  },
  apply(ctx, value) {
    ctx.provide('publishingReleaseService', treeDxReleaseService(ctx.treeDxContentStorage, (value as { repository: string }).repository));
  },
});
