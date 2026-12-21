import type { Pool, PoolClient } from 'pg';
import { inTransaction } from '../../runtime/src/postgres.ts';
import type { InvitationDeliveryResult, InvitationEnrollment } from './invitation-delivery.ts';

type Executor = Pick<Pool, 'query'>;
export type InvitationDeliveryJob = InvitationEnrollment & { invitation_id: string; revision: number };

export type InvitationQueuePolicy = {
  /** Reviewed plugin SQL selecting eligible enrollment fields, including invitation_id. */
  eligibleEnrollments: string;
  recordOutcome(db: PoolClient, invitations: string[], outcome: InvitationDeliveryResult): Promise<void>;
};

export const invitationQueue = {
  async enqueue(db: Executor, id: string) {
    await db.query("INSERT INTO invitation_account_deliveries (invitation_id, revision, status) VALUES ($1,1,'queued')", [id]);
  },
  async retry(db: Executor, id: string) {
    await db.query(`UPDATE invitation_account_deliveries SET status='queued', revision=revision+1, updated_at=clock_timestamp()
      WHERE invitation_id=$1`, [id]);
  },
  worker(pool: Pool, policy: InvitationQueuePolicy) {
    return {
      reserve: () => inTransaction(pool, async db => {
        // A stalled attempt may already have reached the identity provider.
        const { rows: stalled } = await db.query<{ invitation_id: string }>(`UPDATE invitation_account_deliveries
          SET status='needs_review', updated_at=clock_timestamp()
          WHERE status='dispatching' AND updated_at < clock_timestamp() - interval '2 minutes' RETURNING invitation_id`);
        if (stalled.length) await policy.recordOutcome(db, stalled.map(row => row.invitation_id), 'needs_review');
        const { rows: [job] } = await db.query<InvitationDeliveryJob>(`
          SELECT d.invitation_id, d.revision, i.email, i.expires_at, i.enrollment_subject, i.recipient_display_name
          FROM invitation_account_deliveries d JOIN (${policy.eligibleEnrollments}) i USING (invitation_id)
          WHERE d.status='queued' ORDER BY d.updated_at, d.invitation_id LIMIT 1 FOR UPDATE OF d SKIP LOCKED`);
        if (job) await db.query("UPDATE invitation_account_deliveries SET status='dispatching', updated_at=clock_timestamp() WHERE invitation_id=$1", [job.invitation_id]);
        return job;
      }),
      complete: (job: InvitationDeliveryJob, outcome: InvitationDeliveryResult) => inTransaction(pool, async db => {
        const { rowCount } = await db.query(`UPDATE invitation_account_deliveries SET status=$3, updated_at=clock_timestamp()
          WHERE invitation_id=$1 AND revision=$2 AND status='dispatching'`,
        [job.invitation_id, job.revision, outcome === 'needs_review' ? 'needs_review' : 'complete']);
        if (rowCount) await policy.recordOutcome(db, [job.invitation_id], outcome);
      }),
    };
  },
};
