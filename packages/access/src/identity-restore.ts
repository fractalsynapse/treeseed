import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

export async function clearUnconfiguredConnections(transaction: PoolClient, workspace: string) {
  await transaction.query("DELETE FROM identity_connections WHERE workspace_id = $1 AND state = 'unconfigured'", [workspace]);
}

export async function bindRestoredIdentity(transaction: PoolClient, binding: {
  workspaceId: string; participantId: string; provider: string; issuer: string; subject: string; email: string;
}) {
  const identity = 'identity_' + randomUUID();
  await transaction.query(`INSERT INTO participant_identities (id, participant_id, provider, issuer, subject)
    VALUES ($1,$2,$3,$4,$5)`, [identity, binding.participantId, binding.provider, binding.issuer, binding.subject]);
  await transaction.query(`INSERT INTO bundled_verified_addresses (identity_id, workspace_id, email, verified_at)
    VALUES ($1,$2,$3,clock_timestamp())`, [identity, binding.workspaceId, binding.email]);
  return identity;
}
