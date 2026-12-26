import pg, { type Pool, type PoolClient } from 'pg';

export function createPool(): Pool {
  const connectionString = process.env.PGHOST ? undefined : process.env.DATABASE_URL;
  const pool = new pg.Pool({ connectionTimeoutMillis: 2_000, ...(connectionString ? { connectionString } : {}) });
  pool.on('error', (error) => console.error('Idle PostgreSQL connection failed.', error.message));
  return pool;
}

export async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let rollbackError: Error | undefined;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (failure) {
      rollbackError = failure instanceof Error ? failure : new Error(String(failure));
    }
    throw error;
  } finally {
    client.release(rollbackError);
  }
}
