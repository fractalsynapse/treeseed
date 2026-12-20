import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import type {} from '../../runtime/src/database.ts';
import type { WorkspaceDirectoryPolicy, WorkspaceGroup } from './directory.ts';
import type {} from '../../runtime/src/data-access.ts';
import type { PageErrors } from './paging.ts';

declare module 'cordis' {
  interface Context {
    workspaceDirectoryPolicy: {
      authority: WorkspaceDirectoryPolicy<never, WorkspaceGroup, { id: string }>;
      errors: PageErrors;
    };
  }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['workspaceDirectoryPolicy', 'publishingDatabase', 'publishingDataAccess'],
  operations: defineOperations<never>()(ctx => {
    const { authority, errors } = ctx.workspaceDirectoryPolicy;
    return { directory: ctx.publishingDataAccess.workspaces.persistedWorkspaceDirectory(ctx.publishingDatabase, authority), errors, unavailable: authority.unavailable };
  }, {
    listTeams: ({ directory, errors, unavailable }) => participantOperation(unavailable,
      ({ query }, actor) => directory.page(actor, query, errors)),
    getTeam: ({ directory, unavailable }) => participantOperation(unavailable,
      ({ path }, actor) => directory.get(actor, String(path.teamId))),
  }),
});
