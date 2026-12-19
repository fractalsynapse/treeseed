import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';

declare module 'cordis' {
  interface Context {
    workspaceDashboardPolicy: { unavailable(): Error; read(actor: never): Promise<unknown> };
  }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['workspaceDashboardPolicy'],
  operations: defineOperations<never>()(ctx => ctx.workspaceDashboardPolicy, {
    getWorkHome: policy => participantOperation(policy.unavailable, (_input, actor) => policy.read(actor)),
  }),
});
