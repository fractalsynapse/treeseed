import type { PoolClient } from 'pg';

export function visibleGroups<Group extends { id: string }>(groups: readonly Group[], permitted: readonly string[]) {
  const ids = new Set(permitted);
  return groups.filter(({ id }) => ids.has(id));
}

export function assignGroupRole<Role extends string>(roles: readonly Role[], value: string): Role | 'remove' | undefined {
  return value === 'remove' ? value : roles.find(role => role === value);
}

type Query = Pick<PoolClient, 'query'>;

export async function participantChoices(db: Query, workspace: string, grantedOnly: boolean) {
  const { rows } = await db.query<{ participant_id: string; display_name: string | null }>(grantedOnly
    ? `SELECT DISTINCT g.participant_id, p.display_name FROM authority_grants g
       LEFT JOIN workspace_participants p ON (p.id,p.workspace_id)=(g.participant_id,g.workspace_id) WHERE g.workspace_id=$1`
    : 'SELECT id AS participant_id, display_name FROM workspace_participants WHERE workspace_id=$1', [workspace]);
  return rows;
}

export async function participantExists(db: Query, workspace: string, participant: string) {
  const { rowCount } = await db.query('SELECT 1 FROM workspace_participants WHERE workspace_id=$1 AND id=$2', [workspace, participant]);
  return Boolean(rowCount);
}
