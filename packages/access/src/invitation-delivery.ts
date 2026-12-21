import { definePlugin } from '../../sdk/src/sdk.ts';
import { pollTask } from '../../runtime/src/poll-task.ts';
import type { InvitationDeliveryJob, InvitationQueuePolicy } from './invitation-queue.ts';
import type {} from './installed-identity.ts';
import type { keycloakAccounts } from './keycloak-accounts.ts';

export type InvitationDeliveryResult = 'sent' | 'existing_account' | 'needs_review';
type Accounts = ReturnType<typeof keycloakAccounts>;
export type InvitationEnrollment = { email: string; enrollment_subject: string | null; recipient_display_name: string | null; expires_at: Date };

export type InvitationDeliveryPolicy<Job extends InvitationEnrollment> = {
  paused(): Promise<boolean>;
  reserve(): Promise<Job | undefined>;
  open(job: Job): Promise<{
    accounts: Accounts;
    prepareReturn(): Promise<{ clientId: string; redirect: URL }>;
  }>;
  notifyExisting?(job: Job): Promise<boolean>;
  recordSubject(job: Job, subject: string): Promise<boolean>;
  complete(job: Job, outcome: InvitationDeliveryResult): Promise<void>;
};

export function watchInvitationDelivery<Job extends InvitationEnrollment>(policy: InvitationDeliveryPolicy<Job>) {
  async function deliver(job: Job): Promise<InvitationDeliveryResult> {
    const { accounts, prepareReturn } = await policy.open(job);
    const user = await accounts.enroll({
      email: job.email, subject: job.enrollment_subject, displayName: job.recipient_display_name,
    });
    if (!await policy.recordSubject(job, user.id)) return 'existing_account';
    if (user.emailVerified) {
      if (!policy.notifyExisting || job.expires_at.getTime() <= Date.now()) return 'existing_account';
      return await policy.notifyExisting(job) ? 'sent' : 'existing_account';
    }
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

export type InvitationDeliveryExtension = InvitationQueuePolicy & {
  paused(): Promise<boolean>;
  notifyExisting?(job: InvitationDeliveryJob): Promise<boolean>;
  recordSubject(job: InvitationDeliveryJob, subject: string): Promise<boolean>;
  returnAddress(job: InvitationDeliveryJob): { clientId: string; allow: URL; redirect: URL };
};

declare module 'cordis' {
  interface Context {
    invitationDeliveryPolicy: InvitationDeliveryExtension;
    invitationAccountDelivery: { stop(): Promise<void> };
  }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['invitationDeliveryPolicy', 'installedWorkspaceIdentity', 'identityAccounts', 'publishingDataAccess', 'publishingDatabase'],
  provides: ['invitationAccountDelivery'],
  apply(ctx) {
    const { installedWorkspaceIdentity: { admin }, invitationDeliveryPolicy: policy } = ctx;
    const queue = ctx.publishingDataAccess.invitationQueue.worker(ctx.publishingDatabase, policy);
    const stop = admin ? watchInvitationDelivery({
      ...queue, paused: policy.paused, recordSubject: policy.recordSubject, notifyExisting: policy.notifyExisting,
      async open(job) {
        const accounts = ctx.identityAccounts(await admin());
        return { accounts, async prepareReturn() {
          const { clientId, allow, redirect } = policy.returnAddress(job);
          await accounts.ensureActionEmailClient(clientId, allow);
          return { clientId, redirect };
        } };
      },
    }) : async () => {};
    ctx.effect(() => stop);
    ctx.provide('invitationAccountDelivery', { stop });
  },
});
