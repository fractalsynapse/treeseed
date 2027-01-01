import { definePlugin } from '../../sdk/src/sdk.ts';
import type {} from '../../runtime/src/database.ts';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { PublishingError, recordId, titleText } from '../../runtime/src/record-input.ts';
import { assignGroupRole, persistedWorkspaceDirectory, saveWorkspaceGroup } from './directory.ts';
import { privateTestCopy } from './installation-test-copy.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';

type Database = Pick<PoolClient, 'query'>;
export const standaloneWorkspaceId = 'standalone';

export type GroupRole = 'reader' | 'editor' | 'publisher';
const ranks = { reader: 1, editor: 2, publisher: 3 };

async function requireGroupRole(db: Database, actor: Actor, group: string, role: GroupRole) {
  recordId(group);
  if (!actor.administrator && await privateTestCopy(db)) throw new PublishingError(404, 'Record unavailable.');
  const { rows: [membership] } = await db.query<{ role: GroupRole | null }>(
    'SELECT m.role FROM tree_groups g LEFT JOIN tree_members m ON m.group_id = g.id AND m.user_id = $2 WHERE g.id = $1 AND g.workspace_id = $3',
  [group, actor.id, standaloneWorkspaceId]);
  if (!membership || (!actor.administrator && !membership.role)) throw new PublishingError(404, 'Record unavailable.');
  if (!actor.administrator && ranks[membership.role!] < ranks[role]) throw new PublishingError(403, 'Your group role does not permit this change.');
}

export function workingGroups(pool: Pool) {
  async function groups(actor: Actor) {
    if (!actor.administrator && await privateTestCopy(pool)) return [];
    const { rows } = await pool.query<{ id: string; name: string; role: GroupRole }>(
      "SELECT g.id, g.name, CASE WHEN $2 THEN 'publisher' ELSE m.role END AS role FROM tree_groups g LEFT JOIN tree_members m ON m.group_id = g.id AND m.user_id = $1 WHERE g.workspace_id = $3 AND ($2 OR m.role IS NOT NULL) ORDER BY g.name",
      [actor.id, actor.administrator, standaloneWorkspaceId]);
    return rows;
  }

  async function createGroup(actor: Actor, name: string) {
    if (!actor.administrator) throw new PublishingError(403, 'Only the installation administrator can manage groups.');
    const result = await pool.query('INSERT INTO tree_groups (id,name) VALUES ($1,$2) ON CONFLICT (workspace_id,name) DO NOTHING', [randomUUID(), titleText(name)]);
    if (result.rowCount === 0) throw new PublishingError(409, 'A group already has that name.');
  }

  async function setMember(actor: Actor, group: string, email: string, role: string) {
    if (!actor.administrator) throw new PublishingError(403, 'Only the installation administrator can manage groups.');
    const nextRole = assignGroupRole(['reader', 'editor', 'publisher'], role);
    if (!nextRole) throw new PublishingError(400, 'Choose a group role.');
    await inTransaction(pool, async db => {
      await requireGroupRole(db, actor, group, 'publisher');
      const { rows } = await db.query<{ id: string }>('SELECT id FROM tree_users WHERE lower(email) = lower($1)', [email.trim()]);
      if (rows.length !== 1) throw new PublishingError(400, 'Ask the participant to sign in first and enter their verified email.');
      if (nextRole === 'remove') await db.query('DELETE FROM tree_members WHERE group_id = $1 AND user_id = $2', [group, rows[0]!.id]);
      else await db.query('INSERT INTO tree_members VALUES ($1, $2, $3) ON CONFLICT (group_id, user_id) DO UPDATE SET role = EXCLUDED.role', [group, rows[0]!.id, nextRole]);
    });
  }

  async function roster(actor: Actor, group: string) {
    await requireGroupRole(pool, actor, group, 'reader');
    if (!actor.administrator) return [];
    const { rows } = await pool.query<{ email: string; role: GroupRole }>(
      'SELECT u.email,m.role FROM tree_members m JOIN tree_users u ON u.id=m.user_id WHERE m.group_id=$1 ORDER BY lower(u.email),u.id', [group]);
    return rows;
  }

  async function acceptInvitation(db: Database, actor: Actor, group: string, role: GroupRole) {
    await db.query(`INSERT INTO tree_members (group_id,user_id,role) SELECT id,$2,$3 FROM tree_groups WHERE id=$1 AND workspace_id=$4
      ON CONFLICT (group_id,user_id) DO NOTHING`, [group, actor.id, role, standaloneWorkspaceId]);
  }

  return { acceptInvitation, groups, createGroup, setMember, roster, requireRole: requireGroupRole, directory: persistedWorkspaceDirectory, save: saveWorkspaceGroup };
}

export type WorkingGroups = ReturnType<typeof workingGroups>;

declare module 'cordis' {
  interface Context {
    publishingWorkingGroups: WorkingGroups;
  }
}

export default definePlugin({
  provides: ['publishingWorkingGroups'],
  inject: ['publishingDatabase'],
  apply(ctx) {
    ctx.provide('publishingWorkingGroups', workingGroups(ctx.publishingDatabase));
  },
});
