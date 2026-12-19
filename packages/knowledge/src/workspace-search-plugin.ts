import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import type { WorkspaceSearchPolicy, WorkspaceBookQuery } from './workspace-search.ts';

declare module 'cordis' {
  interface Context { workspaceSearchPolicy: WorkspaceSearchPolicy<never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['workspaceSearchPolicy'],
  operations: defineOperations<never>()(ctx => ctx.workspaceSearchPolicy, {
    search: policy => participantOperation(policy.unavailable, ({ query }, actor) => policy.search(actor, query as WorkspaceBookQuery)),
  }),
});
