import { createTransport } from 'nodemailer';
import { definePlugin } from '../../sdk/src/sdk.ts';
import { publishingOrigin } from '../../runtime/src/config.ts';
import type {} from '../../workspace/src/publishing-invitations.ts';
import type {} from './invitation-delivery.ts';

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  provides: ['invitationDeliveryPolicy'],
  inject: ['publishingInvitations'],
  apply(ctx) {
    const origin = publishingOrigin();
    const smtp = process.env.TREESEED_INVITATION_SMTP_URL ?? process.env.TREESEED_ACCOUNT_SMTP_URL;
    const from = process.env.TREESEED_INVITATION_MAIL_FROM ?? process.env.TREESEED_ACCOUNT_MAIL_FROM;
    const mail = smtp && from ? createTransport(smtp) : undefined;
    if (mail) ctx.effect(() => () => mail.close());
    const address = (id: string) => new URL(`/work/invitations/${id}`, origin);
    ctx.provide('invitationDeliveryPolicy', {
      ...ctx.publishingInvitations.delivery,
      paused: async () => false,
      async notifyExisting(item) {
        if (!mail) return false;
        const sent = await mail.sendMail({ from, to: item.email, subject: 'TreeSeed working group invitation',
          text: `You have been invited to a TreeSeed working group. Open ${address(item.invitation_id)} to review and accept your invitation.` });
        if (!sent.accepted.length) throw new Error('Invitation mail was rejected.');
        return true;
      },
      returnAddress(item) {
        return { clientId: 'treeseed-group-invitations', allow: new URL('/work/invitations/*', origin),
          redirect: address(item.invitation_id) };
      },
    });
  },
});
