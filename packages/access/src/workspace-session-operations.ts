import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';

declare module 'cordis' {
  interface Context {
    workspaceSessionPolicy: { unavailable(): Error; project(actor: never): unknown };
  }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['workspaceSessionPolicy'],
  operations: defineOperations<never>()(ctx => ctx.workspaceSessionPolicy, {
    getSession: scope => participantOperation(scope.unavailable, (_input, actor) => scope.project(actor)),
  }),
});
