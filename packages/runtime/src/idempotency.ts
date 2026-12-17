import { digestJson, type Json } from './digest.ts';
import type { Pool, PoolClient } from 'pg';
import { inTransaction } from './postgres.ts';
export type Intent = {
  workspaceId: string;
  actorId: string;
  operationId: string;
  targetId: string;
  idempotencyKey: string;
  normalizedInput: Json | ((transaction: PoolClient) => Promise<Json>);
};

export type IntentActions<Result> = {
  authorize(transaction: PoolClient, replay?: Result): Promise<void>;
  execute(transaction: PoolClient): Promise<Result>;
  replay?(transaction: PoolClient, result: Result): Promise<Result>;
};

export async function commitIntent<Result extends Json>(
  pool: Pool, intent: Intent, actions: IntentActions<Result>, conflict: (message: string) => Error,
): Promise<Result> {
  const key = [intent.workspaceId, intent.actorId, intent.operationId, intent.targetId, intent.idempotencyKey];

  return inTransaction(pool, async (transaction) => {
    await transaction.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify(key)]);
    // Authorize the current request before disclosure of replay or conflict state.
    await actions.authorize(transaction);
    const digest = digestJson(typeof intent.normalizedInput === 'function'
      ? await intent.normalizedInput(transaction) : intent.normalizedInput);
    const { rows: [existing] } = await transaction.query<{ request_digest: string; result: Result }>(`
      SELECT request_digest, result FROM idempotent_writes
      WHERE (workspace_id, actor_id, operation_id, target_id, idempotency_key) = ($1, $2, $3, $4, $5)
    `, key);

    if (existing) {
      if (existing.request_digest !== digest) throw conflict('The key belongs to a different request.');
      await actions.authorize(transaction, existing.result);
      return actions.replay ? actions.replay(transaction, existing.result) : existing.result;
    }

    const result = await actions.execute(transaction);
    await transaction.query(`
      INSERT INTO idempotent_writes (workspace_id, actor_id, operation_id, target_id, idempotency_key, request_digest, result)
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
    `, [...key, digest, JSON.stringify(result)]);
    return result;
  });
}
