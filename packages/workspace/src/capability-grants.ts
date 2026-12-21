import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

export type ScopedCapabilities = {
  capabilities: string[];
  teamIds: string[];
  workspaceCapabilities?: string[];
  teamCapabilities?: Record<string, string[]>;
};
export type CapabilityGrant = { id: string; participant_id: string; team_id: string | null; capabilities: string[]; revision: number; revoked_at: Date | null };
type Query = Pick<PoolClient, 'query'>;

export function scopedCapability(actor: ScopedCapabilities, capability: string, teamId: string | null) {
  const global = actor.workspaceCapabilities ?? actor.capabilities;
  return global.includes(capability) || (teamId !== null && actor.teamCapabilities?.[teamId]?.includes(capability) === true);
}

export function withCapabilityGrants<Actor extends ScopedCapabilities>(principal: Actor, grants: readonly Pick<CapabilityGrant, 'team_id' | 'capabilities'>[]): Actor {
  if (!grants.length) return principal;
  const byTeam: Record<string, string[]> = {};
  const global = new Set(principal.capabilities);
  for (const row of grants) {
    if (row.team_id) byTeam[row.team_id] = [...new Set([...(byTeam[row.team_id] ?? []), ...row.capabilities])];
    else for (const capability of row.capabilities) global.add(capability);
  }
  return {
    ...principal, workspaceCapabilities: [...global], teamCapabilities: byTeam,
    capabilities: [...new Set([...global, ...Object.values(byTeam).flat()])],
    teamIds: [...new Set([...principal.teamIds, ...Object.keys(byTeam)])],
  };
}

export function capabilityGrantStore() {
  return {
    async directory(db: Query, workspace: string, ids: readonly string[]) {
      if (!ids.length) return new Map<string, Pick<CapabilityGrant, 'id' | 'participant_id' | 'team_id'>>();
      const { rows } = await db.query<Pick<CapabilityGrant, 'id' | 'participant_id' | 'team_id'>>(
        'SELECT id, participant_id, team_id FROM authority_grants WHERE workspace_id = $1 AND id = ANY($2::text[])', [workspace, ids]);
      return new Map(rows.map(row => [row.id, row]));
    },
    async active(db: Query, workspace: string, participant: string) {
      const { rows } = await db.query<Pick<CapabilityGrant, 'capabilities' | 'team_id'>>(`SELECT capabilities, team_id FROM authority_grants
        WHERE workspace_id=$1 AND participant_id=$2 AND revoked_at IS NULL`, [workspace, participant]);
      return rows;
    },
    async list(db: Query, workspace: string, after: string, limit: number, participant?: string) {
      const { rows } = await db.query<CapabilityGrant>(`SELECT * FROM authority_grants WHERE workspace_id=$1 AND id COLLATE "C" > $2
        AND ($3::text IS NULL OR participant_id=$3) ORDER BY id COLLATE "C" LIMIT $4`, [workspace, after, participant ?? null, limit]);
      return rows;
    },
    async create(db: Query, { workspace, participant, team, capabilities, actor, reason, issuedAt }: {
      workspace: string; participant: string; team: string | null; capabilities: string[]; actor: string; reason: string; issuedAt?: Date;
    }) {
      const { rows: [row] } = await db.query<CapabilityGrant>(`INSERT INTO authority_grants
        (id,workspace_id,participant_id,team_id,capabilities,issued_by,reason,issued_at) VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,now())) RETURNING *`,
      [`authority_${randomUUID()}`, workspace, participant, team, capabilities, actor, reason, issuedAt]);
      return row!;
    },
    async workspaceHolders(db: Query, workspace: string, participants: readonly string[], capability: string) {
      const { rows } = await db.query<{ id: string }>(`SELECT DISTINCT p.id FROM workspace_participants p
        JOIN authority_grants g ON g.workspace_id=p.workspace_id AND g.participant_id=p.id
        WHERE p.workspace_id=$1 AND p.id=ANY($2::text[]) AND g.team_id IS NULL AND g.revoked_at IS NULL
          AND $3=ANY(g.capabilities)`, [workspace, participants, capability]);
      return rows.map(({ id }) => id);
    },
    async lock(db: Query, workspace: string, id: string) {
      const { rows: [row] } = await db.query<CapabilityGrant>('SELECT * FROM authority_grants WHERE workspace_id=$1 AND id=$2 FOR UPDATE', [workspace, id]);
      return row;
    },
    async revoke(db: Query, id: string, actor: string, reason: string) {
      const { rows: [row] } = await db.query<CapabilityGrant>(`UPDATE authority_grants SET revoked_at=now(),revoked_by=$2,
        revoke_reason=$3,revision=revision+1 WHERE id=$1 RETURNING *`, [id, actor, reason]);
      return row!;
    },
  };
}
