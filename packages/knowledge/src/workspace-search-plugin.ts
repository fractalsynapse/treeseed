import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import { searchWorkspaceSources, type WorkspaceSearchPolicy, type WorkspaceBookQuery } from './workspace-search.ts';

declare module 'cordis' {
  interface Context { workspaceSearchPolicy: WorkspaceSearchPolicy<never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['workspaceSearchPolicy', 'publishingDatabase'],
  operations: defineOperations<never>()(ctx => ({ policy: ctx.workspaceSearchPolicy, db: ctx.publishingDatabase }), {
    search: ({ policy, db }) => participantOperation(policy.unavailable, async ({ query }, actor) => {
      const request = query as WorkspaceBookQuery;
      const { kind, sources, errors, filters } = await policy.prepare(actor, request);
      return searchWorkspaceSources(db, actor, request, kind, sources, errors, filters);
    }),
  }),
});
