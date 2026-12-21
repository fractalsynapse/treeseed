import type { PoolClient } from 'pg';

type Query = Pick<PoolClient, 'query'>;
export type BrokerReference = { issuer: string; clientId: string; credentialRef: string };

export type ConnectionRow = {
  id: string; provider: string; issuer: string; client_id: string; credential_ref: string; revision: number;
  state: 'unconfigured' | 'configured' | 'verified' | 'failed' | 'disabled'; checked_at: Date | null; check_revision: number | null;
  check_succeeded: boolean | null; enabled: boolean;
};
export const projectIdentityConnection = (row: ConnectionRow) => ({ id: row.id, provider: row.provider, issuer: row.issuer, clientId: row.client_id,
  revision: row.revision, state: row.state, checkedAt: row.checked_at?.toISOString() ?? null });

export function matchesBroker(broker: BrokerReference | undefined, row: Pick<ConnectionRow, 'issuer' | 'client_id' | 'credential_ref'>) {
  return Boolean(broker && row.issuer === broker.issuer && row.client_id === broker.clientId && row.credential_ref === broker.credentialRef);
}

export const identityConnections = {
  async directory(db: Query, workspace: string, ids: readonly string[]) {
    if (!ids.length) return new Map<string, Pick<ConnectionRow, 'id' | 'provider'>>();
    const { rows } = await db.query<Pick<ConnectionRow, 'id' | 'provider'>>(
      'SELECT id, provider FROM identity_connections WHERE workspace_id = $1 AND id = ANY($2::text[])', [workspace, ids]);
    return new Map(rows.map(row => [row.id, row]));
  },
  async provision(db: Query, workspace: string, providers: Record<string, BrokerReference>) {
    for (const [provider, broker] of Object.entries(providers)) {
      await db.query(`INSERT INTO identity_connections (id, workspace_id, provider, issuer, client_id, credential_ref, state)
        VALUES ($1,$2,$3,$4,$5,$6,'unconfigured') ON CONFLICT DO NOTHING`,
      [`connection_${provider}`, workspace, provider, broker.issuer, broker.clientId, broker.credentialRef]);
    }
  },
  async read(db: Query, workspace: string, id: string, lock = false) {
    const { rows: [row] } = await db.query<ConnectionRow>(`SELECT * FROM identity_connections WHERE workspace_id = $1 AND id = $2${lock ? ' FOR UPDATE' : ''}`, [workspace, id]);
    return row;
  },
  async provider(db: Query, workspace: string, provider: string) {
    const { rows: [row] } = await db.query<ConnectionRow>('SELECT * FROM identity_connections WHERE workspace_id = $1 AND provider = $2', [workspace, provider]);
    return row;
  },
  async enabled(db: Query, workspace: string) {
    const { rows } = await db.query<ConnectionRow>('SELECT * FROM identity_connections WHERE workspace_id = $1 AND enabled', [workspace]);
    return rows;
  },
  async lockVerifiedProviders(db: Query, workspace: string) {
    const { rows } = await db.query<{ provider: string }>(
      "SELECT provider FROM identity_connections WHERE workspace_id=$1 AND enabled AND state='verified' FOR SHARE", [workspace]);
    return rows.map(({ provider }) => provider);
  },
  async list(db: Query, workspace: string, after: string, limit: number) {
    const { rows } = await db.query<ConnectionRow>(`SELECT * FROM identity_connections WHERE workspace_id = $1 AND id COLLATE "C" > $2
      ORDER BY id COLLATE "C" LIMIT $3`, [workspace, after, limit]);
    return rows;
  },
  async configure(db: Query, workspace: string, id: string, actor: string, settings: BrokerReference) {
    const { rows: [row] } = await db.query<ConnectionRow>(`UPDATE identity_connections SET issuer = $2, client_id = $3, credential_ref = $4,
      state = 'configured', revision = revision + 1, checked_at = NULL, check_revision = NULL, check_succeeded = NULL, enabled = FALSE, changed_by = $5
      WHERE id = $1 AND workspace_id = $6 RETURNING *`, [id, settings.issuer, settings.clientId, settings.credentialRef, actor, workspace]);
    return row;
  },
  async disable(db: Query, workspace: string, id: string, actor: string, reason: string) {
    const { rows: [row] } = await db.query<ConnectionRow>(`UPDATE identity_connections SET state = 'disabled', enabled = FALSE,
      revision = revision + 1, reason = $2, changed_by = $3 WHERE id = $1 AND workspace_id = $4 RETURNING *`, [id, reason, actor, workspace]);
    return row;
  },
  async verify(db: Query, workspace: string, id: string, actor: string) {
    const { rows: [row] } = await db.query<ConnectionRow>(`UPDATE identity_connections SET state = 'verified', enabled = TRUE,
      revision = revision + 1, changed_by = $2 WHERE id = $1 AND workspace_id = $3 RETURNING *`, [id, actor, workspace]);
    return row;
  },
  async recordCheck(db: Query, workspace: string, id: string, revision: number, passed: boolean, at?: Date) {
    const { rowCount } = await db.query(`UPDATE identity_connections SET checked_at = COALESCE($5, now()), check_revision = $3, check_succeeded = $4,
      state = CASE WHEN NOT $4 AND state <> 'disabled' THEN 'failed' ELSE state END
      WHERE id = $1 AND workspace_id = $2 AND revision = $3`, [id, workspace, revision, passed, at ?? null]);
    return Boolean(rowCount);
  },
};

export function configuredBrokerIssuer(issuer: string) {
  const url = new URL(issuer);
  return url.protocol === 'https:' && !url.username && !url.password && !url.hash && !url.search ? url.href : undefined;
}

export function checkedBrokerRevision(row: ConnectionRow, broker: BrokerReference | undefined) {
  return matchesBroker(broker, row) && row.check_revision === row.revision && row.check_succeeded === true;
}
