import { hostedAccountMail, localAccountMail } from '../../access/src/account-provider.ts';

export function publishingNotificationSender(origin: URL) {
  const { TREESEED_ACCOUNT_SMTP_URL: relay, TREESEED_ACCOUNT_MAIL_FROM: sender, TREESEED_ACCOUNT_MAIL_ORIGIN: inbox } = process.env;
  const local = origin.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(origin.hostname);
  const send = relay || sender ? hostedAccountMail(relay, sender, 'TreeSeed') : local && inbox ? localAccountMail(inbox, 'TreeSeed') : undefined;
  return send && ((address: string, subject: string, text: string) => send(address, { subject, text }));
}
