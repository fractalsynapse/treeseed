import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { pageOrderedWorkspaceItems, type PageErrors } from './paging.ts';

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

export async function participantDisplayNames(db: Query, workspace: string, ids: readonly string[]) {
  if (!ids.length) return new Map<string, string>();
  const { rows } = await db.query<{ id: string; display_name: string }>(
    'SELECT id, display_name FROM workspace_participants WHERE workspace_id = $1 AND id = ANY($2::text[])', [workspace, ids]);
  return new Map(rows.map(row => [row.id, row.display_name]));
}

export async function findWorkspaceParticipant(db: Query, workspace: string, participant: string) {
  const { rows: [row] } = await db.query<{ display_name: string }>(
    'SELECT display_name FROM workspace_participants WHERE workspace_id = $1 AND id = $2', [workspace, participant]);
  return row;
}

export async function participantExists(db: Query, workspace: string, participant: string) {
  const { rowCount } = await db.query('SELECT 1 FROM workspace_participants WHERE workspace_id=$1 AND id=$2', [workspace, participant]);
  return Boolean(rowCount);
}

type GroupQuery = { cursor?: string; limit?: number };
type DirectoryActor = { id: string; workspaceId: string };
export type WorkspaceGroup = { id: string; name: string; description: string };

export async function saveWorkspaceGroup(db: Query, workspace: string, group: WorkspaceGroup, position: number) {
  await db.query(`INSERT INTO tree_groups (id, workspace_id, stable_id, name, description, position)
    VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (workspace_id, stable_id)
    DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description, position=EXCLUDED.position`,
  [randomUUID(), workspace, group.id, group.name, group.description, position]);
}

export type WorkspaceDirectoryPolicy<Actor, Group extends WorkspaceGroup, Result extends { id: string }> = {
  permitted(actor: Actor): readonly string[];
  project(group: Group): Result;
  unavailable(): Error;
};

export function workspaceDirectory<Actor extends DirectoryActor, Group extends WorkspaceGroup, Result extends { id: string }>(
  groups: readonly Group[], policy: WorkspaceDirectoryPolicy<Actor, Group, Result>,
) {
  function list(actor: Actor) { return visibleGroups(groups, policy.permitted(actor)).map(policy.project); }
  return {
    list,
    get(actor: Actor, id: string) {
      const item = list(actor).find(group => group.id === id);
      if (!item) throw policy.unavailable();
      return item;
    },
    page(actor: Actor, query: GroupQuery, db: Query, errors: PageErrors) {
      const items = list(actor);
      return pageOrderedWorkspaceItems(db, actor.workspaceId, query, items,
        limit => JSON.stringify(['teams', actor.id, actor.workspaceId, items, limit]), errors);
    },
  };
}

export function persistedWorkspaceDirectory<Actor extends DirectoryActor, Result extends { id: string }>(
  db: Query, policy: WorkspaceDirectoryPolicy<Actor, WorkspaceGroup, Result>,
) {
  async function directory(actor: Actor) {
    const { rows } = await db.query<WorkspaceGroup>(`SELECT coalesce(stable_id, id::text) AS id, name, description
      FROM tree_groups WHERE workspace_id=$1 ORDER BY position, name COLLATE "C", coalesce(stable_id, id::text)`, [actor.workspaceId]);
    return workspaceDirectory(rows, policy);
  }
  return {
    async list(actor: Actor) { return (await directory(actor)).list(actor); },
    async get(actor: Actor, id: string) { return (await directory(actor)).get(actor, id); },
    async page(actor: Actor, query: GroupQuery, errors: PageErrors) { return (await directory(actor)).page(actor, query, db, errors); },
  };
}
