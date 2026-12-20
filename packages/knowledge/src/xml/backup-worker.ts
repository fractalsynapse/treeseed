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

export async function claimBackup<Job extends QueryResultRow>(db: Query, workspace: string, installation = false) {
  const { rows: [job] } = await db.query<Job>(`UPDATE knowledge_xml_backup_jobs SET state='creating',started_at=clock_timestamp() WHERE id=(
    SELECT id FROM knowledge_xml_backup_jobs WHERE workspace_id=$1 AND (series_id IS NULL)=$2 AND state IN ('creating','queued')
      ORDER BY (state='creating') DESC,requested_at,id LIMIT 1
  ) RETURNING *`, [workspace, installation]);
  return job;
}
