import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import { watchNoticeDelivery, workspaceNotices, type NoticeDelivery, type WorkspaceNoticePolicy } from './notice-workflow.ts';
import type { Json } from '../../runtime/src/digest.ts';
import type { NoticePreferences } from './notice-preferences.ts';
import type {} from '../../runtime/src/database.ts';

type NoticePolicy = WorkspaceNoticePolicy<never, string, never, Json & { id: string }> & { delivery?: NoticeDelivery };

declare module 'cordis' {
  interface Context {
    workspaceNoticePolicy: NoticePolicy;
    workspaceNoticeFeed: ReturnType<typeof workspaceNotices<never, string, never, Json & { id: string }>>;
  }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['workspaceNoticePolicy', 'publishingDatabase', 'publishingDataAccess'],
  provides: ['workspaceNoticeFeed'],
  apply(ctx) {
    ctx.provide('workspaceNoticeFeed', workspaceNotices(ctx.publishingDataAccess, ctx.workspaceNoticePolicy));
    const { delivery } = ctx.workspaceNoticePolicy;
    if (delivery) ctx.effect(() => watchNoticeDelivery(ctx.publishingDataAccess, ctx.publishingDatabase, delivery));
  },
  operations: defineOperations<never>()(ctx => ({
    pool: ctx.publishingDatabase,
    unavailable: ctx.workspaceNoticePolicy.unavailable,
    notices: ctx.workspaceNoticeFeed,
  }), {
    getNoticePreferences: scope => participantOperation(scope.unavailable, (_input, actor) => scope.notices.preferences(scope.pool, actor)),
    saveNoticePreferences: scope => participantOperation(scope.unavailable,
      ({ body }, actor, key) => scope.notices.save(scope.pool, actor, body as NoticePreferences, key)),
    listNotices: scope => participantOperation(scope.unavailable, ({ query }, actor) => scope.notices.list(scope.pool, actor, query)),
    markNoticeRead: scope => participantOperation(scope.unavailable, ({ path }, actor, key) => scope.notices.markRead(scope.pool, actor, String(path.noticeId), key)),
  }),
});
