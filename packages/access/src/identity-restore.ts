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

type ArchivedRow = Record<string, string | null>;

export function detachArchivedIdentityRows(table: string, rows: ArchivedRow[], columns: string[]) {
  if (table === 'participant_identities') {
    return { rows: rows.map(row => ({ ...row, restore_detached: 'true' })), columns: [...columns, 'restore_detached'] };
  }
  if (table === 'identity_connections') {
    return { rows: rows.map(row => ({ ...row, credential_ref: 'restore-not-configured', client_id: 'restore-not-configured' })),
      columns: [...columns, 'credential_ref', 'client_id'] };
  }
  if (table === 'account_sign_in_changes') {
    return { rows: rows.map(row => ({ ...row, session_digest: 'restore-detached', start_key: row.id,
      request_digest: 'restore-detached', provider_snapshot: 'restore-detached' })),
      columns: [...columns, 'session_digest', 'start_key', 'request_digest', 'provider_snapshot'] };
  }
  return { rows, columns };
}
