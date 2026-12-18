import type { Pool, PoolClient, QueryResultRow } from 'pg';

export async function runBackupJob<Job>(pool: Pool, lockKey: string, operations: {
  claim(worker: PoolClient): Promise<Job | undefined>;
  execute(job: Job): Promise<unknown>;
  fail(worker: PoolClient, job: Job, error: unknown): Promise<unknown>;
  idle?(): Promise<unknown>;
}) {
  const worker = await pool.connect();
  let locked = false;
  let dispose: Error | undefined;
  try {
    const { rows: [lock] } = await worker.query<{ held: boolean }>('SELECT pg_try_advisory_lock(hashtext($1)) AS held', [lockKey]);
    if (!lock?.held) return;
    locked = true;
    const job = await operations.claim(worker);
    if (!job) { await operations.idle?.(); return; }
    try { await operations.execute(job); }
    catch (error) { await operations.fail(worker, job, error); }
  } finally {
    if (locked) try { await worker.query('SELECT pg_advisory_unlock(hashtext($1))', [lockKey]); }
    catch { dispose = new Error('The historical backup lock could not be released.'); }
    worker.release(dispose);
  }
}

type Query = Pick<PoolClient, 'query'>;

export async function claimBackup<Job extends QueryResultRow>(db: Query, scope: { kind: 'installation' } | { kind: 'workspace'; id: string }) {
  // The profile selects its queue and its archive contents independently.
  const workspace = scope.kind === 'workspace';
  const table = workspace ? 'knowledge_xml_backup_jobs' : 'tree_transfer_backups';
  const start = workspace ? ',started_at=clock_timestamp()' : '';
  const filter = workspace ? 'workspace_id=$1 AND ' : '';
  const { rows: [job] } = await db.query<Job>(`UPDATE ${table} SET state='creating'${start} WHERE id=(
    SELECT id FROM ${table} WHERE ${filter}state IN ('creating','queued')
      ORDER BY (state='creating') DESC,requested_at,id LIMIT 1
  ) RETURNING *`, scope.kind === 'workspace' ? [scope.id] : []);
  return job;
}
