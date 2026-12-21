import type { Pool, PoolClient } from 'pg';
import { pollTask } from '../../../runtime/src/poll-task.ts';
import type { PublishingDataAccess } from '../../../runtime/src/data-access.ts';
import { storeArchiveBackup, type BlobRef, type HistoricalFiles } from './archive-files.ts';
import { xmlHeader, xmlKey, xmlRecords, type XmlFormat, type XmlRecord } from './format.ts';
import { seriesMetadata, snapshotMetadata, xmlId, type XmlSeries, type XmlSnapshot } from './snapshots.ts';

type Actor = { id: string };
type Authority = 'read' | 'create';

export type HistoricalKnowledgePolicy<Principal> = {
  authorize(actor: Principal, action: Authority): void;
  canRead(actor: Principal): boolean;
  unavailable(): Error;
  idempotencyConflict(message: string): Error;
  origin: URL;
  base: string;
  format: XmlFormat;
  publicTemplateSnapshots(db: PoolClient): Promise<string[]>;
} & ({
  records(db: PoolClient, workspace: string, logicalId: string): Promise<AsyncIterable<XmlRecord>>;
  archive?: never;
} | {
  records?: never;
  archive: {
    sourceName?: string;
    stableUrl?: string;
    exactUrl?(id: string): string;
    snapshotId(): string;
    capture(db: PoolClient, workspace: string, logicalId: string): Promise<{ records: Iterable<XmlRecord> | AsyncIterable<XmlRecord>; blobs: BlobRef[] }>;
    saved(db: PoolClient, snapshot: XmlSnapshot): Promise<unknown>;
    maximumBytes?: number;
  };
});

export type HistoricalKnowledgeBackups<Principal extends Actor> = ReturnType<typeof historicalWorkspaceBackups<Principal>>;

export function historicalWorkspaceBackups<Principal extends Actor>(
  data: Pick<PublishingDataAccess, 'commitIntent' | 'exports' | 'readProjection' | 'workspaceBackups' | 'xml'>,
  pool: Pool, workspace: string, files: HistoricalFiles, policy: HistoricalKnowledgePolicy<Principal>,
) {
  const { workspaceBackups: backups, xml } = data;
  const { format, origin, base, authorize, unavailable } = policy;
  const existingSeries = (db: Pick<Pool, 'query'>) => xml.findSeriesByProfile(db, workspace, 'historical_knowledge');
  const snapshot = (db: Pick<Pool, 'query'>, id: string) => xml.fetchSnapshot(unavailable, db, workspace, id);
  const series = (db: Pick<Pool, 'query'>, id: string, lock = false) => xml.fetchSeries(unavailable, db, workspace, id, lock);
  const cleanup = backups.expiredArchiveCleanup(pool, workspace, files);
  if (!policy.records && !policy.archive) throw new Error('Historical knowledge needs an archive record source.');

  async function head(actor: Principal, series: XmlSeries) {
    authorize(actor, 'read');
    if (series.audience !== 'authenticated' || series.profile !== 'historical_knowledge') throw unavailable();
    return series.head_id ? snapshot(pool, series.head_id) : null;
  }

  async function status(actor: Principal, id: string, checkRead = true) {
    if (checkRead) authorize(actor, 'read');
    const job = await backups.readBackupJob(pool, workspace, id);
    if (!job) throw unavailable();
    const saved = job.snapshot_id && policy.canRead(actor)
      ? snapshotMetadata(format.version, base, await series(pool, job.series_id), await snapshot(pool, job.snapshot_id),
        origin, policy.archive?.exactUrl?.(job.snapshot_id))
      : null;
    return { backupId: job.id, seriesId: job.series_id, requestedAt: job.requested_at.toISOString(), state: job.state, snapshot: saved, problem: job.problem };
  }

  async function attachments(db: PoolClient) {
    const refs = new Map<string, BlobRef>();
    for (const pack of await data.exports.listStoredMarkdownChecksums(db, workspace)) {
      refs.set(pack.sha, await files.retainDownload(pack.id, 'text/markdown', pack.sha));
    }
    const publicTemplates = await policy.publicTemplateSnapshots(db);
    const { rows: saved } = await db.query<XmlSnapshot & { prefix_digest: string | null; blobs: BlobRef[] | null }>(`
      SELECT s.*,r.prefix_digest,r.blobs FROM ${data.readProjection('xmlSnapshot')} s
      JOIN ${data.readProjection('xmlSeries')} x ON x.id=s.series_id
      LEFT JOIN ${data.readProjection('xmlBackupRecipe')} r ON r.snapshot_id=s.id
      WHERE s.workspace_id=$1 AND (x.audience<>'public' OR x.profile<>'template' OR s.id=ANY($2::text[])) ORDER BY s.id`,
    [workspace, publicTemplates]);
    for (const entry of saved) {
      if (entry.prefix_digest && entry.blobs) {
        refs.set(entry.prefix_digest, { sha256: entry.prefix_digest, mediaType: 'application/xml' });
        for (const blob of entry.blobs) if (!refs.has(blob.sha256)) refs.set(blob.sha256, blob);
      } else if (!refs.has(entry.sha256)) {
        refs.set(entry.sha256, await files.retainDownload(entry.id, 'application/xml', entry.sha256));
      }
    }
    return [...refs.values()].sort((a, b) => a.sha256.localeCompare(b.sha256, 'en'));
  }

  function generate(job: NonNullable<Awaited<ReturnType<typeof backups.readBackupJob>>>) {
    return xml.xmlTransaction(pool, async db => {
      await db.query("SET LOCAL TIME ZONE 'UTC'");
      await backups.lockArchiveArtifacts(db, workspace);
      const { rows: [installation] } = await db.query<{ name: string; logical_id: string; cutoff: Date; total: string }>(`
        SELECT w.name,COALESCE(r.source_workspace_id,w.id) AS logical_id,transaction_timestamp() AS cutoff,
          (SELECT count(*) FROM ${data.readProjection('workspace')} AS workspaces)::text AS total
        FROM ${data.readProjection('installation')} i JOIN ${data.readProjection('workspace')} w ON w.id=i.workspace_id
        LEFT JOIN ${data.readProjection('xmlRestoration')} r ON r.workspace_id=w.id WHERE i.workspace_id=$1`, [workspace]);
      if (!installation || installation.total !== '1') throw new Error('Historical knowledge requires a single installed workspace.');
      const adapter = policy.archive;
      const captured = adapter && await adapter.capture(db, workspace, installation.logical_id);
      const records = captured?.records ?? await policy.records!(db, workspace, installation.logical_id);
      const saved = await series(db, job.series_id, true);
      const id = adapter?.snapshotId() ?? xmlId('snapshot');
      const counts = new Map<string, number>();
      const archive: XmlRecord = { kind: 'backup', id: job.id, key: xmlKey('backup', job.id),
        fields: [{ name: 'series_id', value: job.series_id }, { name: 'requested_at', value: job.requested_at.toISOString() },
          { name: 'workspace_id', value: installation.logical_id }] };
      async function* prefix() {
        yield* xmlHeader(format, { id, profile: 'historical_knowledge', asOf: installation.cutoff.toISOString() }, adapter?.sourceName ?? installation.name);
        if (!adapter) yield* xmlRecords([archive]);
        for await (const row of records) {
          counts.set(row.kind, (counts.get(row.kind) ?? 0) + 1);
          if (row.links?.length) counts.set('relationship', (counts.get('relationship') ?? 0) + row.links.length);
          yield* xmlRecords([row]);
        }
      }
      const { recipe, sha256, bytes } = await storeArchiveBackup(files, id, prefix(),
        () => captured ? Promise.resolve(captured.blobs) : attachments(db), adapter?.maximumBytes);
      const metadata: XmlSnapshot = { id, workspace_id: workspace, series_id: saved.id, snapshot_at: installation.cutoff,
        content_digest: recipe.prefixDigest, sha256, bytes, pins: [],
        counts: [...counts].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([kind, count]) => ({ kind, count })) };
      await backups.saveBackupSnapshot(db, metadata, recipe, { id: job.id });
      await adapter?.saved(db, metadata);
    });
  }

  return {
    head,
    status,
    async start(actor: Principal, key: string) {
      authorize(actor, 'create');
      const id = await data.commitIntent(pool, { operationId: 'startKnowledgeXmlBackup', workspaceId: workspace,
        actorId: actor.id, targetId: workspace, idempotencyKey: key, normalizedInput: {} }, {
        async authorize() { policy.authorize(actor, 'create'); },
        async execute(db) {
          await backups.lockBackupSeries(db, workspace);
          const existing = await existingSeries(db);
          const seriesId = existing?.id ?? xmlId('series');
          if (!existing) await xml.insertSeries(db, { id: seriesId, workspace_id: workspace, profile: 'historical_knowledge',
            audience: 'authenticated', scope: { mode: 'entire_workspace' }, owner_id: null, owner_kind: null });
          const id = xmlId('backup');
          await backups.queueBackup(db, workspace, seriesId, id);
          return id;
        },
      }, policy.idempotencyConflict);
      return status(actor, id, false);
    },
    async list(actor: Principal, cursor?: string) {
      authorize(actor, 'read');
      const found = await existingSeries(pool);
      const row = found && (!cursor || found.id > cursor) ? found : undefined;
      if (!row) return { items: [], nextCursor: null };
      const current = await head(actor, row);
      const stable = policy.archive?.stableUrl;
      const links = stable ? { stable, exact: current ? policy.archive?.exactUrl?.(current.id) : undefined } : undefined;
      return { items: [seriesMetadata(format.version, base, row, current, origin, links)], nextCursor: null };
    },
    async history(actor: Principal, series: XmlSeries, cursor?: string) {
      authorize(actor, 'read');
      const after = cursor ? await snapshot(pool, cursor) : null;
      if (after && after.series_id !== series.id) throw unavailable();
      const rows = await xml.listSnapshots(pool, workspace, series.id, cursor, 26);
      return { items: rows.slice(0, 25).map(row => snapshotMetadata(format.version, base, series, row, origin, policy.archive?.exactUrl?.(row.id))),
        nextCursor: rows.length > 25 ? rows[24].id : null };
    },
    watch() {
      return pollTask(() => backups.runWorkspaceBackup(pool, workspace, {
        generate, idle: cleanup, failure: { code: 'unavailable', message: 'The backup could not be saved. Start a new backup to retry.' },
        report: error => console.error('Historical knowledge backup failed.', error instanceof Error ? error.message : 'Unknown cause.'),
      }), () => console.error('The Historical knowledge worker could not run.'));
    },
  };
}
