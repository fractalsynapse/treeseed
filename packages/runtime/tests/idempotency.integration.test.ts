import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { PoolClient } from 'pg';
import { commitIntent } from '../src/idempotency.ts';
import { createPool } from '../src/postgres.ts';

test('PostgreSQL commits a write and its retry receipt together', async () => {
  if (process.env.TREESEED_ISOLATED_ACCEPTANCE !== '1') throw new Error('Run the integration suite in the isolated Compose project.');
  const pool = createPool();
  const workspace = `test_${randomUUID()}`;
  const intent = {
    workspaceId: workspace, actorId: 'integration', operationId: 'fixture_test', targetId: 'fixture',
    idempotencyKey: 'concurrent', normalizedInput: { target: 10, unit: 'days' },
  };
  const insert = async (transaction: PoolClient) => {
    await transaction.query('INSERT INTO audit_idempotency_records (workspace_id, manifest) VALUES ($1, $2)', [workspace, intent.normalizedInput]);
    return { id: workspace };
  };
  const allow = async () => {};
  const conflict = (message: string) => new Error(message);

  try {
    await pool.query('CREATE TABLE audit_idempotency_records (workspace_id text PRIMARY KEY, manifest jsonb)');
    await assert.rejects(commitIntent(pool, intent, {
      authorize: allow,
      async execute(transaction) {
        await insert(transaction);
        throw new Error('operation interrupted');
      },
    }, conflict), /operation interrupted/);
    assert.equal((await pool.query('SELECT 1 FROM audit_idempotency_records WHERE workspace_id=$1', [workspace])).rowCount, 0);
    assert.equal((await pool.query('SELECT 1 FROM idempotent_writes WHERE workspace_id=$1', [workspace])).rowCount, 0);

    const actions = { authorize: allow, execute: insert };
    const [first, replay] = await Promise.all([
      commitIntent(pool, intent, actions, conflict),
      commitIntent(pool, { ...intent, normalizedInput: { unit: 'days', target: 10 } }, actions, conflict),
    ]);
    assert.deepEqual(first, replay);
    await assert.rejects(commitIntent(pool, { ...intent, normalizedInput: { target: 15, unit: 'days' } }, actions, conflict), /belongs to a different request/);
    await assert.rejects(commitIntent(pool, intent, {
      ...actions, authorize: async () => { throw new Error('access revoked'); },
    }, conflict), /access revoked/);
    assert.equal((await pool.query('SELECT 1 FROM idempotent_writes WHERE workspace_id=$1', [workspace])).rowCount, 1);
  } finally {
    try {
      await pool.query('DELETE FROM idempotent_writes WHERE workspace_id=$1', [workspace]);
      await pool.query('DROP TABLE audit_idempotency_records');
    } finally {
      await pool.end();
    }
  }
});
