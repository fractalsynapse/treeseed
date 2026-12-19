import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import { watchNoticeDelivery, type WorkspaceNoticeOperations } from './notice-workflow.ts';
import type { NoticePreferences } from './notice-preferences.ts';
import type {} from '../../runtime/src/database.ts';

declare module 'cordis' {
  interface Context { workspaceNoticePolicy: WorkspaceNoticeOperations<never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['workspaceNoticePolicy', 'publishingDatabase', 'publishingDataAccess'],
  apply(ctx) {
    const { delivery } = ctx.workspaceNoticePolicy;
    if (delivery) ctx.effect(() => watchNoticeDelivery(ctx.publishingDataAccess, ctx.publishingDatabase, delivery));
  },
  operations: defineOperations<never>()(ctx => ctx.workspaceNoticePolicy, {
    getNoticePreferences: scope => participantOperation(scope.unavailable, (_input, actor) => scope.preferences(actor)),
    saveNoticePreferences: scope => participantOperation(scope.unavailable,
      ({ body }, actor, key) => scope.save(actor, body as NoticePreferences, key)),
    listNotices: scope => participantOperation(scope.unavailable, ({ query }, actor) => scope.list(actor, query)),
    markNoticeRead: scope => participantOperation(scope.unavailable, ({ path }, actor, key) => scope.markRead(actor, String(path.noticeId), key)),
  }),
});
