import { pollTask } from '../../runtime/src/poll-task.ts';
import type { keycloakAccounts } from './keycloak-accounts.ts';

export type InvitationDeliveryResult = 'sent' | 'existing_account' | 'needs_review';
type Accounts = ReturnType<typeof keycloakAccounts>;
type Enrollment = { email: string; enrollment_subject: string | null; recipient_display_name: string | null; expires_at: Date };

export type InvitationDeliveryPolicy<Job extends Enrollment> = {
  paused(): Promise<boolean>;
  reserve(): Promise<Job | undefined>;
  open(job: Job): Promise<{
    accounts: Accounts;
    prepareReturn(): Promise<{ clientId: string; redirect: URL }>;
  }>;
  recordSubject(job: Job, subject: string): Promise<boolean>;
  complete(job: Job, outcome: InvitationDeliveryResult): Promise<void>;
};

export function watchInvitationDelivery<Job extends Enrollment>(policy: InvitationDeliveryPolicy<Job>) {
  async function deliver(job: Job): Promise<InvitationDeliveryResult> {
    const { accounts, prepareReturn } = await policy.open(job);
    const user = await accounts.enroll({
      email: job.email, subject: job.enrollment_subject, displayName: job.recipient_display_name,
    });
    if (!await policy.recordSubject(job, user.id) || user.emailVerified) return 'existing_account';
    const address = await prepareReturn();
    const seconds = Math.floor((job.expires_at.getTime() - Date.now()) / 1000);
    if (seconds <= 0) return 'existing_account';
    await accounts.sendSetup(user.id, { ...address, seconds });
    return 'sent';
  }
  return pollTask(async () => {
    if (await policy.paused()) return;
    const job = await policy.reserve();
    if (!job) return;
    const outcome = await deliver(job).catch(() => 'needs_review' as const);
    await policy.complete(job, outcome);
  }, () => console.error('An invitation delivery could not be recorded.'), 2_000);
}
