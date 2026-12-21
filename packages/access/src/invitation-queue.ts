import type { Pool, PoolClient } from 'pg';
import { inTransaction } from '../../runtime/src/postgres.ts';
import type { InvitationDeliveryResult, InvitationEnrollment } from './invitation-delivery.ts';

type Executor = Pick<Pool, 'query'>;
export type InvitationDeliveryJob = InvitationEnrollment & { invitation_id: string; revision: number };

export type InvitationQueuePolicy = {
  eligibleEnrollments(db: PoolClient, invitations: readonly string[]): Promise<Omit<InvitationDeliveryJob, 'revision'>[]>;
  recordOutcome(db: PoolClient, invitations: string[], outcome: InvitationDeliveryResult): Promise<void>;
};

export const invitationQueue = {
  async enqueue(db: Executor, id: string) {
    await db.query("INSERT INTO invitation_account_deliveries (invitation_id, revision, status) VALUES ($1,1,'queued')", [id]);
  },
  async lock(db: Executor, id: string) {
    await db.query('SELECT 1 FROM invitation_account_deliveries WHERE invitation_id=$1 FOR UPDATE', [id]);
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
        let after: { updated_at: string; invitation_id: string } | undefined;
        for (;;) {
          const { rows: candidates } = await db.query<{ invitation_id: string; revision: number; updated_at: string }>(`
            SELECT invitation_id, revision, updated_at::text FROM invitation_account_deliveries
            WHERE status='queued' AND ($1::timestamptz IS NULL OR (updated_at, invitation_id) > ($1, $2))
            ORDER BY updated_at, invitation_id LIMIT 50 FOR UPDATE SKIP LOCKED`,
          [after?.updated_at ?? null, after?.invitation_id ?? null]);
          if (!candidates.length) return;
          const eligible = new Map((await policy.eligibleEnrollments(db, candidates.map(row => row.invitation_id)))
            .map(record => [record.invitation_id, record]));
          const candidate = candidates.find(row => eligible.has(row.invitation_id));
          if (candidate) {
            await db.query("UPDATE invitation_account_deliveries SET status='dispatching', updated_at=clock_timestamp() WHERE invitation_id=$1",
              [candidate.invitation_id]);
            return { ...eligible.get(candidate.invitation_id)!, revision: candidate.revision };
          }
          after = candidates.at(-1);
        }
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
