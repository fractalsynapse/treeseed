import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import type {} from '../../runtime/src/database.ts';
import type { workspaceDirectory } from './directory.ts';
import type { PageErrors } from './paging.ts';

declare module 'cordis' {
  interface Context {
    workspaceDirectoryPolicy: {
      directory: ReturnType<typeof workspaceDirectory<never, never, { id: string }>>;
      errors: PageErrors;
      unavailable(): Error;
    };
  }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['workspaceDirectoryPolicy', 'publishingDatabase'],
  operations: defineOperations<never>()(ctx => ({ ...ctx.workspaceDirectoryPolicy, pool: ctx.publishingDatabase }), {
    listTeams: ({ directory, errors, pool, unavailable }) => participantOperation(unavailable,
      ({ query }, actor) => directory.page(actor, query, pool, errors)),
    getTeam: ({ directory, unavailable }) => participantOperation(unavailable,
      ({ path }, actor) => directory.get(actor, String(path.teamId))),
  }),
});
