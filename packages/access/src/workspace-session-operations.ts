import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import type {} from '../../runtime/src/database.ts';
import { readWorkspaceSession, type WorkspaceSessionPolicy, type readParticipantAccount } from './workspace-account.ts';

declare module 'cordis' {
  interface Context {
    workspaceSessionPolicy: WorkspaceSessionPolicy<never, Awaited<ReturnType<typeof readParticipantAccount>>>;
  }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['workspaceSessionPolicy', 'publishingDatabase'],
  operations: defineOperations<never>()(ctx => ({ policy: ctx.workspaceSessionPolicy, db: ctx.publishingDatabase }), {
    getSession: ({ policy, db }) => participantOperation(policy.unavailable, (_input, actor) => readWorkspaceSession(db, actor, policy)),
  }),
});
