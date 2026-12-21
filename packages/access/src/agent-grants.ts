import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

type Query = Pick<PoolClient, 'query'>;
type Owner = { id: string; workspaceId: string };
export type AgentGrantRecord = { id: string; agent_id: string; sponsor_id: string; scopes: string[]; team_id: string | null; target_ids: string[];
  expires_at: Date; revision: number; revoked_at: Date | null };

export type GrantAuthority = {
  id: string; sponsorId: string; scopes: string[]; teamId: string | null; targetIds: string[]; visibleTeams: string[];
};

export const projectAgentGrant = (row: AgentGrantRecord, now: Date) => ({ id: row.id, agentId: row.agent_id, sponsorId: row.sponsor_id, scopes: row.scopes,
  teamId: row.team_id, targetIds: row.target_ids, expiresAt: row.expires_at.toISOString(), revision: row.revision,
  state: row.revoked_at ? 'revoked' : row.expires_at <= now ? 'expired' : 'active',
  ...(row.revoked_at && { revokedAt: row.revoked_at.toISOString() }),
});

export function selectRecordAuthority(actor: { grants?: GrantAuthority[] }, capability: string, recordId: string, teamId: string | null, visibility: 'team' | 'organization', sponsorId?: string | null) {
  return actor.grants?.find((grant) => grant.scopes.includes(capability)
    && (sponsorId === undefined || sponsorId === grant.sponsorId)
    && (!grant.teamId || grant.teamId === teamId)
    && (!grant.targetIds.length || grant.targetIds.includes(recordId))
    && (visibility === 'organization' || (teamId !== null && grant.visibleTeams.includes(teamId))));
}

export const agentGrantRecords = {
  async directory(db: Query, workspace: string, ids: readonly string[]) {
    if (!ids.length) return new Map<string, Pick<AgentGrantRecord, 'id' | 'sponsor_id' | 'agent_id'>>();
    const { rows } = await db.query<Pick<AgentGrantRecord, 'id' | 'sponsor_id' | 'agent_id'>>(
      'SELECT id, sponsor_id, agent_id FROM agent_grants WHERE workspace_id = $1 AND id = ANY($2::text[])', [workspace, ids]);
    return new Map(rows.map(row => [row.id, row]));
  },
  async active(db: Query, workspace: string, agentId: string, now: Date) {
    const { rows } = await db.query<AgentGrantRecord>(`SELECT * FROM agent_grants WHERE workspace_id = $1 AND agent_id = $2
      AND revoked_at IS NULL AND expires_at > $3 ORDER BY cardinality(target_ids) DESC, created_at DESC, id`, [workspace, agentId, now]);
    return rows;
  },
  async lockActive(db: Query, agent: Owner, grantId: string) {
    const { rowCount } = await db.query(`SELECT 1 FROM agent_grants WHERE id = $1 AND agent_id = $2 AND workspace_id = $3
      AND revoked_at IS NULL AND expires_at > now() FOR SHARE`, [grantId, agent.id, agent.workspaceId]);
    return Boolean(rowCount);
  },
  async list(db: Query, sponsor: Owner, after: string, limit: number) {
    const { rows } = await db.query<AgentGrantRecord>(`SELECT issued.* FROM agent_grants issued
      LEFT JOIN agent_grants previous ON previous.id = $3 AND previous.workspace_id = $1 AND previous.sponsor_id = $2
      WHERE issued.workspace_id = $1 AND issued.sponsor_id = $2
      AND (previous.id IS NULL OR (issued.created_at, issued.id COLLATE "C") < (previous.created_at, previous.id COLLATE "C"))
      ORDER BY issued.created_at DESC, issued.id COLLATE "C" DESC LIMIT $4`, [sponsor.workspaceId, sponsor.id, after, limit]);
    return rows;
  },
  async issue(db: Query, sponsor: Owner, input: { agentId: string; scopes: string[]; teamId: string | null; targetIds: string[]; expiresAt: Date }) {
    const { rows: [row] } = await db.query<AgentGrantRecord>(`INSERT INTO agent_grants
      (id, workspace_id, agent_id, sponsor_id, scopes, team_id, target_ids, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [`grant_${randomUUID()}`, sponsor.workspaceId, input.agentId, sponsor.id, input.scopes, input.teamId, input.targetIds, input.expiresAt]);
    return row;
  },
  async lock(db: Query, sponsor: Owner, id: string) {
    const { rows: [row] } = await db.query<AgentGrantRecord>('SELECT * FROM agent_grants WHERE workspace_id = $1 AND sponsor_id = $2 AND id = $3 FOR UPDATE',
      [sponsor.workspaceId, sponsor.id, id]);
    return row;
  },
  async revoke(db: Query, sponsor: Owner, id: string, now: Date, reason: string) {
    const { rows: [row] } = await db.query<AgentGrantRecord>(`UPDATE agent_grants SET revoked_at = $2,
      revoke_reason = $3, revision = revision + 1 WHERE id = $1 AND workspace_id = $4 AND sponsor_id = $5 RETURNING *`,
    [id, now, reason, sponsor.workspaceId, sponsor.id]);
    return row;
  },
};

export function activeGrantExpiry(value: string, now: Date, invalid: (message: string) => Error) {
  const expiresAt = new Date(value);
  if (expiresAt <= now || !Number.isFinite(expiresAt.getTime())) throw invalid('Choose a future grant expiry.');
  return expiresAt;
}

export function normalizeGrantScope(input: { teamId?: string; targetIds?: string[]; scopes: string[] }) {
  return { teamId: input.teamId ?? null, targetIds: [...(input.targetIds ?? [])].sort(), scopes: [...input.scopes].sort() };
}

export function assertGrantRevocable(row: AgentGrantRecord, revision: number, now: Date, conflict: (message: string) => Error) {
  if (row.revision !== revision) throw conflict('This record changed. Reopen it and review the current state.');
  if (row.revoked_at || row.expires_at <= now) throw conflict('Only an active grant can be revoked.');
}

export async function resolveGrantAuthorities<AgentSponsor>(
  rows: readonly AgentGrantRecord[], resolveSponsor: (id: string) => Promise<AgentSponsor | null>,
  access: (sponsor: AgentSponsor, row: AgentGrantRecord) => { scopes: string[]; visibleTeams: string[] } | undefined,
) {
  const resolved = new Map<string, AgentSponsor | null>();
  for (const id of new Set(rows.map(row => row.sponsor_id))) resolved.set(id, await resolveSponsor(id));
  return rows.flatMap(row => {
    const sponsor = resolved.get(row.sponsor_id);
    const scope = sponsor && access(sponsor, row);
    return scope?.scopes.length ? [{ id: row.id, sponsorId: row.sponsor_id, teamId: row.team_id, targetIds: row.target_ids, ...scope }] : [];
  });
}
