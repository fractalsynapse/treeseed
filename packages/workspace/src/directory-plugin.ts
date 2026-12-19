import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import type {} from '../../runtime/src/database.ts';
import type { WorkspaceDirectoryPolicy, WorkspaceGroup } from './directory.ts';
import type {} from './working-groups.ts';
import type { PageErrors } from './paging.ts';

declare module 'cordis' {
  interface Context {
    workspaceDirectoryPolicy: {
      groups: readonly WorkspaceGroup[];
      authority: WorkspaceDirectoryPolicy<never, WorkspaceGroup, { id: string }>;
      errors: PageErrors;
    };
  }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['workspaceDirectoryPolicy', 'publishingDatabase', 'publishingWorkingGroups'],
  operations: defineOperations<never>()(ctx => {
    const { groups, authority, errors } = ctx.workspaceDirectoryPolicy;
    return { directory: ctx.publishingWorkingGroups.directory(groups, authority), errors, unavailable: authority.unavailable, pool: ctx.publishingDatabase };
  }, {
    listTeams: ({ directory, errors, pool, unavailable }) => participantOperation(unavailable,
      ({ query }, actor) => directory.page(actor, query, pool, errors)),
    getTeam: ({ directory, unavailable }) => participantOperation(unavailable,
      ({ path }, actor) => directory.get(actor, String(path.teamId))),
  }),
});
