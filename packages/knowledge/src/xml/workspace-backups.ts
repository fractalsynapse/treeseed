import type { Pool, PoolClient } from 'pg';
import { inTransaction } from '../../../runtime/src/postgres.ts';
import { claimBackup, runBackupJob } from './backup-worker.ts';
import type { BackupRecipe, HistoricalFiles } from './archive-files.ts';
import { insertSnapshot, setSnapshotHead, type XmlSnapshot } from './snapshots.ts';

type Query = Pick<PoolClient, 'query'>;
type Failure = { code: string; message: string };
type Job = { id: string; workspace_id: string; series_id: string; state: 'queued' | 'creating' | 'ready' | 'failed';
  requested_at: Date; snapshot_id: string | null; problem: Failure | null };

export async function readBackupJob(db: Query, workspace: string, id: string) {
  const { rows: [job] } = await db.query<Job>('SELECT * FROM knowledge_xml_backup_jobs WHERE id=$1 AND workspace_id=$2', [id, workspace]);
  return job;
}

export async function queueBackup(db: Query, workspace: string, series: string, id: string) {
  await db.query("INSERT INTO knowledge_xml_backup_jobs(id,workspace_id,series_id,state) VALUES($1,$2,$3,'queued')", [id, workspace, series]);
}

type InstallationJob = Pick<Job, 'id' | 'state' | 'requested_at'> & { owner_id: string; export_id: string | null };

export function queueInstallationBackup(db: Query, id: string, owner: string) {
  return db.query("INSERT INTO knowledge_xml_backup_jobs (id,workspace_id,owner_id,state) VALUES($1,'standalone',$2,'queued')", [id, owner]);
}

export async function installationBackupJobs(db: Query) {
  const { rows } = await db.query<InstallationJob>(`SELECT id, owner_id, state, requested_at, CASE WHEN state='ready' THEN id END AS export_id
    FROM knowledge_xml_backup_jobs WHERE workspace_id='standalone' AND series_id IS NULL ORDER BY requested_at DESC,id LIMIT 10`);
  return rows;
}

export function finishInstallationBackup(db: Query, id: string) {
  return db.query("UPDATE knowledge_xml_backup_jobs SET state='ready' WHERE id=$1 AND workspace_id='standalone' AND series_id IS NULL", [id]);
}

export function runInstallationBackup(pool: Pool, execute: (job: Pick<InstallationJob, 'id' | 'owner_id'>) => Promise<unknown>, report: (error: unknown) => void) {
  return runBackupJob(pool, 'treeseed-publishing-backup', {
    claim: worker => claimBackup<InstallationJob>(worker, 'standalone', true),
    execute,
    async fail(worker, job, error) {
      report(error);
      await worker.query("UPDATE knowledge_xml_backup_jobs SET state='failed',problem=$2 WHERE id=$1 AND state<>'ready'",
        [job.id, { code: 'backup_failed', message: 'The backup could not be saved.' }]);
    },
  });
}

export function lockBackupSeries(db: Query, workspace: string) {
  return db.query("SELECT pg_advisory_xact_lock(hashtext('backup-series:' || $1))", [workspace]);
}

export function lockArchiveArtifacts(db: Query, workspace: string) {
  return db.query("SELECT pg_advisory_xact_lock(hashtext('historical-artifacts:' || $1))", [workspace]);
}

export async function saveBackupSnapshot(db: PoolClient, snapshot: XmlSnapshot, recipe: BackupRecipe,
  job: { id: string; restored?: { requestedAt: string; startedAt: string } }) {
  await insertSnapshot(db, snapshot);
  await db.query('INSERT INTO knowledge_xml_backup_recipes(snapshot_id,prefix_digest,blobs) VALUES($1,$2,$3)',
    [snapshot.id, recipe.prefixDigest, JSON.stringify(recipe.blobs)]);
  await setSnapshotHead(db, snapshot.series_id, snapshot.id);
  if (job.restored) {
    await db.query(`INSERT INTO knowledge_xml_backup_jobs(id,workspace_id,series_id,requested_at,state,started_at,snapshot_id)
      VALUES($1,$2,$3,$4,'ready',$5,$6)`, [job.id, snapshot.workspace_id, snapshot.series_id, job.restored.requestedAt, job.restored.startedAt, snapshot.id]);
  } else {
    await db.query("UPDATE knowledge_xml_backup_jobs SET state='ready',snapshot_id=$1 WHERE id=$2", [snapshot.id, job.id]);
  }
}

export async function restoreBackupArtifacts(db: PoolClient, files: HistoricalFiles, input: {
  markdown: readonly { id: string; sha256: string }[];
  xml: readonly { id: string; sha256: string; recipe?: BackupRecipe }[];
  backup: Omit<XmlSnapshot, 'bytes'>;
  recipe: BackupRecipe;
  job: { id: string; requestedAt: string; startedAt: string };
}) {
  for (const { id, sha256 } of input.markdown) await files.install(id, 'text/markdown', sha256);
  for (const { id, sha256, recipe } of input.xml) await files.install(id, 'application/xml', sha256, recipe);
  const bytes = await files.install(input.backup.id, 'application/xml', input.backup.sha256, input.recipe);
  const { id, ...restored } = input.job;
  await saveBackupSnapshot(db, { ...input.backup, bytes }, input.recipe, { id, restored });
}

export function expiredArchiveCleanup(pool: Pool, workspace: string, files: HistoricalFiles) {
  let lastCollection = 0;
  return async () => {
    if (Date.now() - lastCollection < 60 * 60 * 1000) return;
    await inTransaction(pool, async db => {
      await lockArchiveArtifacts(db, workspace);
      await db.query('DELETE FROM knowledge_xml_imports WHERE workspace_id=$1 AND receipt IS NULL AND expires_at<clock_timestamp()', [workspace]);
      const { rows } = await db.query<BackupRecipe>(`SELECT r.prefix_digest AS "prefixDigest",r.blobs FROM knowledge_xml_backup_recipes r
        JOIN knowledge_xml_snapshots s ON s.id=r.snapshot_id WHERE s.workspace_id=$1
        UNION ALL SELECT payload->'archive'->'recipe'->>'prefixDigest',payload->'archive'->'recipe'->'blobs'
        FROM knowledge_xml_imports WHERE workspace_id=$1 AND payload->>'profile'='historical_knowledge'`, [workspace]);
      const retained = new Set(rows.flatMap(recipe => [recipe.prefixDigest, ...recipe.blobs.map(blob => blob.sha256)]));
      await files.collect(retained, new Date(Date.now() - 24 * 60 * 60 * 1000));
    });
    lastCollection = Date.now();
  };
}

export function runWorkspaceBackup(pool: Pool, workspace: string, operations: {
  generate(job: Job): Promise<unknown>; idle(): Promise<void>; report(error: unknown): void; failure: Failure;
}) {
  return runBackupJob(pool, `historical-worker:${workspace}`, {
    claim: worker => claimBackup<Job>(worker, workspace),
    execute: operations.generate,
    idle: operations.idle,
    async fail(worker, job, error) {
      operations.report(error);
      await worker.query("UPDATE knowledge_xml_backup_jobs SET state='failed',problem=$2 WHERE id=$1", [job.id, operations.failure]);
    },
  });
}
