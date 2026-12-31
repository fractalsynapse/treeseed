import { definePlugin } from '../../sdk/src/sdk.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { standaloneWorkspaceId } from './working-groups.ts';
import type { PublicationNoticeView } from './default-notice-policy.ts';
import type {} from './notice-operations.ts';
import { publishingEmailRules, queueBookNotifications, sendBookNotifications } from './publishing-email-notices.ts';
import type { CollectionDelivery } from '../../publication/src/collections.ts';
import { publishingOrigin } from '../../runtime/src/config.ts';
import { pollTask } from '../../runtime/src/poll-task.ts';
import { hostedAccountMail, localAccountMail } from '../../access/src/account-provider.ts';

export { publishingNoticeChoices } from './default-notice-policy.ts';

function publishingNotices(ctx: import('cordis').Context) {
  const { publishingDatabase: pool, workspaceNoticeFeed: feed } = ctx;
  const scoped = (actor: Actor) => ({ ...actor, workspaceId: standaloneWorkspaceId }) as never;
  const queueBookUpdates: CollectionDelivery = (db, source, release) =>
    queueBookNotifications(db, release.id, source.group_id, release.manifest, release.created_at);
  return {
    queueBookUpdates,
    emailRules: publishingEmailRules(pool),
    readPreferences: (actor: Actor) => feed.preferences(pool, scoped(actor)),
    feed: (actor: Actor, unread = false) => feed.page(pool, scoped(actor), '', 100, unread) as Promise<PublicationNoticeView[]>,
    markRead: (actor: Actor, event: string) => feed.acknowledge(pool, scoped(actor), event),
    savePreferences: (actor: Actor, enabledTopics: string[]) => feed.savePreferences(pool, scoped(actor), { enabledTopics }),
  };
}

declare module 'cordis' { interface Context { publishingNotices: ReturnType<typeof publishingNotices>; } }
export default definePlugin({
  catalogScoped: true,
  provides: ['publishingNotices'],
  inject: ['publishingDatabase', 'workspaceNoticeFeed'],
  appendedMigrations: ['../../../config/postgres/migrations/018_publishing_notification_rules.sql'],
  apply(ctx) {
    ctx.provide('publishingNotices', publishingNotices(ctx));
    const origin = publishingOrigin();
    const { TREESEED_ACCOUNT_SMTP_URL: relay, TREESEED_ACCOUNT_MAIL_FROM: sender, TREESEED_ACCOUNT_MAIL_ORIGIN: inbox } = process.env;
    const local = origin.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(origin.hostname);
    const send = relay || sender ? hostedAccountMail(relay, sender, 'TreeSeed') : local && inbox ? localAccountMail(inbox, 'TreeSeed') : undefined;
    if (send) ctx.effect(() => pollTask(() => sendBookNotifications(ctx.publishingDatabase, origin,
      (address, subject, text) => send(address, { subject, text })), () => console.error('TreeSeed could not deliver book notifications.'), 1000));
  },
});
