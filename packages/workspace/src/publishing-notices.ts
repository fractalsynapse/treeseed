import { definePlugin } from '../../sdk/src/sdk.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { standaloneWorkspaceId } from './working-groups.ts';
import type { PublicationNoticeView } from './default-notice-policy.ts';
import type {} from './notice-operations.ts';

export { publishingNoticeChoices } from './default-notice-policy.ts';

function publishingNotices(ctx: import('cordis').Context) {
  const { publishingDatabase: pool, workspaceNoticeFeed: feed } = ctx;
  const scoped = (actor: Actor) => ({ ...actor, workspaceId: standaloneWorkspaceId }) as never;
  return {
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
  apply(ctx) { ctx.provide('publishingNotices', publishingNotices(ctx)); },
});
