import type { PoolClient } from 'pg';

export async function privateTestCopy(db: Pick<PoolClient, 'query'>) {
  const { rows: [row] } = await db.query<{ private: boolean }>(
    "SELECT to_jsonb(i)->>'test_copy'='true' AS private FROM installation_workspace i WHERE singleton");
  return row?.private === true;
}
