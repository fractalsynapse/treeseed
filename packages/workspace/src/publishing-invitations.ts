import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Actor } from '../../access/src/publishing-identity.ts';
import type { InvitationDeliveryExtension } from '../../access/src/invitation-delivery.ts';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { PublishingError, recordId } from '../../runtime/src/record-input.ts';
import { definePlugin } from '../../sdk/src/sdk.ts';
import { standaloneWorkspaceId, type WorkingGroups, type GroupRole } from './working-groups.ts';
import type {} from '../../access/src/installed-identity.ts';

const groupRoles = new Set<string>(['reader', 'editor', 'publisher']);
const pending = 'closed_at IS NULL AND expires_at > clock_timestamp()';
const unavailable = () => new PublishingError(404, 'Invitation unavailable.');
const normalizedEmail = (email: string) => email.trim().toLowerCase();

type Invitation = {
  id: string; group_id: string; email: string; role: GroupRole; subject: string | null;
  delivery: 'queued' | 'sent' | 'existing_account' | 'needs_review'; expires_at: Date; group: string;
};

function publishingInvitations(pool: Pool, groups: WorkingGroups, { invitationQueue: queue, identities }: PublishingDataAccess,
  identity: { issuer: string; provider: string; canDeliver: boolean }) {
  const { canDeliver } = identity;
  async function authorize(db: Pool | PoolClient, actor: Actor, group: string) {
    if (!actor.administrator) throw unavailable();
    await groups.requireRole(db, actor, group, 'publisher');
  }

  async function read(db: Pool | PoolClient, id: string, lock = false) {
    const { rows: [row] } = await db.query<Invitation>(`SELECT i.*,g.name AS "group" FROM publishing_group_invitations i
      JOIN tree_groups g ON g.id=i.group_id WHERE i.id=$1 AND ${pending} ${lock ? 'FOR UPDATE OF i' : ''}`,
    [recordId(id)]);
    if (!row) throw unavailable();
    return row;
  }

  async function requireRecipient(db: Pool | PoolClient, actor: Actor, row: Invitation) {
    if (row.subject !== actor.id || row.email !== normalizedEmail(actor.email)) throw unavailable();
    const binding = await identities.find(db, { issuer: identity.issuer, provider: identity.provider, subject: actor.id }, standaloneWorkspaceId);
    if (binding?.participantId !== actor.id ||
      await identities.verifiedAddress(db, standaloneWorkspaceId, binding.id, actor.id, identity.provider) !== row.email) throw unavailable();
  }

  const delivery: Pick<InvitationDeliveryExtension, 'eligibleEnrollments' | 'recordOutcome' | 'recordSubject'> = {
    async eligibleEnrollments(db, ids) {
      const { rows } = await db.query<Awaited<ReturnType<InvitationDeliveryExtension['eligibleEnrollments']>>[number]>(`
        SELECT id::text AS invitation_id, email, subject AS enrollment_subject, NULL::text AS recipient_display_name, expires_at
        FROM publishing_group_invitations WHERE id::text=ANY($1::text[]) AND ${pending}`, [ids]);
      return rows;
    },
    async recordOutcome(db, ids, outcome) {
      await db.query(`UPDATE publishing_group_invitations SET delivery=$2 WHERE id::text=ANY($1::text[]) AND closed_at IS NULL`, [ids, outcome]);
    },
    async recordSubject(job, subject) {
      const { rowCount } = await pool.query(`UPDATE publishing_group_invitations SET subject=$2
        WHERE id=$1 AND ${pending} AND (subject IS NULL OR subject=$2)`, [job.invitation_id, subject]);
      return Boolean(rowCount);
    },
  };

  return {
    delivery, canDeliver,
    async list(actor: Actor, group: string) {
      await authorize(pool, actor, group);
      const { rows } = await pool.query<Invitation>(`SELECT id,email,role,subject,delivery,expires_at FROM publishing_group_invitations
        WHERE group_id=$1 AND ${pending} ORDER BY created_at DESC,id LIMIT 100`, [group]);
      return rows;
    },
    async issue(actor: Actor, group: string, email: string, role: string) {
      if (!canDeliver) throw new PublishingError(503, 'Account delivery is unavailable. Configure identity administration first.');
      const address = normalizedEmail(email);
      if (address.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address) || !groupRoles.has(role)) {
        throw new PublishingError(422, 'Enter an email address and choose a group role.');
      }
      await inTransaction(pool, async db => {
        await authorize(db, actor, group);
        await db.query(`UPDATE publishing_group_invitations SET closed_at=clock_timestamp()
          WHERE group_id=$1 AND email=$2 AND closed_at IS NULL AND expires_at <= clock_timestamp()`, [group, address]);
        const id = randomUUID();
        const { rowCount } = await db.query(`INSERT INTO publishing_group_invitations (id,group_id,email,role,expires_at)
          VALUES ($1,$2,$3,$4,clock_timestamp() + interval '48 hours')
          ON CONFLICT (group_id,email) WHERE closed_at IS NULL DO NOTHING`, [id, group, address, role]);
        if (!rowCount) throw new PublishingError(409, 'An invitation is already pending for that address.');
        await queue.enqueue(db, id);
      });
    },
    async change(actor: Actor, group: string, id: string, retry: boolean) {
      await inTransaction(pool, async db => {
        await authorize(db, actor, group);
        if (retry) {
          if (!canDeliver) throw new PublishingError(503, 'Account delivery is unavailable.');
          // Lock the queue row first, matching the worker's reservation and completion order.
          await queue.lock(db, recordId(id));
        }
        const row = await read(db, id, true);
        if (row.group_id !== group) throw unavailable();
        if (retry) {
          if (row.delivery !== 'needs_review') throw new PublishingError(409, 'Only a failed delivery can be retried.');
          await db.query("UPDATE publishing_group_invitations SET delivery='queued' WHERE id=$1", [row.id]);
          await queue.retry(db, row.id);
        } else {
          await db.query('UPDATE publishing_group_invitations SET closed_at=clock_timestamp() WHERE id=$1', [row.id]);
        }
      });
    },
    async forRecipient(actor: Actor, id: string) {
      const row = await read(pool, id);
      await requireRecipient(pool, actor, row);
      return row;
    },
    accept(actor: Actor, id: string) {
      return inTransaction(pool, async db => {
        const row = await read(db, id, true);
        await requireRecipient(db, actor, row);
        await groups.acceptInvitation(db, actor, row.group_id, row.role);
        await db.query('UPDATE publishing_group_invitations SET closed_at=clock_timestamp(),accepted_by=$2 WHERE id=$1', [row.id, actor.id]);
        return row.group_id;
      });
    },
  };
}

declare module 'cordis' {
  interface Context { publishingInvitations: ReturnType<typeof publishingInvitations>; }
}

export default definePlugin({
  catalogScoped: true,
  provides: ['publishingInvitations'],
  inject: ['publishingDatabase', 'publishingDataAccess', 'publishingWorkingGroups', 'installedWorkspaceIdentity', 'installedIdentityPolicy'],
  migrations: ['./../../../config/postgres/migrations/012_publishing_invitations.sql'],
  apply(ctx) {
    const { issuer, session } = ctx.installedIdentityPolicy;
    ctx.provide('publishingInvitations', publishingInvitations(ctx.publishingDatabase, ctx.publishingWorkingGroups,
      ctx.publishingDataAccess, { issuer: issuer.href, provider: session.localProvider, canDeliver: Boolean(ctx.installedWorkspaceIdentity.admin) }));
  },
});
