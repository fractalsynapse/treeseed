import { definePlugin } from '../../sdk/src/sdk.ts';
import type {} from '../../runtime/src/database.ts';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { PublishingError, recordId, titleText } from '../../runtime/src/record-input.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';

type Database = Pick<PoolClient, 'query'>;
export const standaloneWorkspaceId = 'standalone';

export type GroupRole = 'reader' | 'editor' | 'publisher';
const ranks = { reader: 1, editor: 2, publisher: 3 };

async function requireGroupRole(db: Database, actor: Actor, group: string, role: GroupRole) {
  recordId(group);
  const { rows: [membership] } = await db.query<{ role: GroupRole | null }>(
    'SELECT m.role FROM tree_groups g LEFT JOIN tree_members m ON m.group_id = g.id AND m.user_id = $2 WHERE g.id = $1', [group, actor.id]);
  if (!membership || (!actor.administrator && !membership.role)) throw new PublishingError(404, 'Record unavailable.');
  if (!actor.administrator && ranks[membership.role!] < ranks[role]) throw new PublishingError(403, 'Your group role does not permit this change.');
}

export function workingGroups(pool: Pool) {
  async function groups(actor: Actor) {
    const { rows } = await pool.query<{ id: string; name: string; role: GroupRole }>(
      "SELECT g.id, g.name, CASE WHEN $2 THEN 'publisher' ELSE m.role END AS role FROM tree_groups g LEFT JOIN tree_members m ON m.group_id = g.id AND m.user_id = $1 WHERE $2 OR m.role IS NOT NULL ORDER BY g.name",
      [actor.id, actor.administrator]);
    return rows;
  }

  async function createGroup(actor: Actor, name: string) {
    if (!actor.administrator) throw new PublishingError(403, 'Only the installation administrator can manage groups.');
    const result = await pool.query('INSERT INTO tree_groups VALUES ($1, $2) ON CONFLICT (name) DO NOTHING', [randomUUID(), titleText(name)]);
    if (result.rowCount === 0) throw new PublishingError(409, 'A group already has that name.');
  }

  async function setMember(actor: Actor, group: string, email: string, role: string) {
    if (!actor.administrator) throw new PublishingError(403, 'Only the installation administrator can manage groups.');
    if (!['reader', 'editor', 'publisher', 'remove'].includes(role)) throw new PublishingError(400, 'Choose a group role.');
    await inTransaction(pool, async db => {
      await requireGroupRole(db, actor, group, 'publisher');
      const { rows } = await db.query<{ id: string }>('SELECT id FROM tree_users WHERE lower(email) = lower($1)', [email.trim()]);
      if (rows.length !== 1) throw new PublishingError(400, 'Ask the participant to sign in first and enter their verified email.');
      if (role === 'remove') await db.query('DELETE FROM tree_members WHERE group_id = $1 AND user_id = $2', [group, rows[0]!.id]);
      else await db.query('INSERT INTO tree_members VALUES ($1, $2, $3) ON CONFLICT (group_id, user_id) DO UPDATE SET role = EXCLUDED.role', [group, rows[0]!.id, role]);
    });
  }

  return { groups, createGroup, setMember, requireRole: requireGroupRole };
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
