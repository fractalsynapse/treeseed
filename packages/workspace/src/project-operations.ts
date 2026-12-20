import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import type { Json } from '../../runtime/src/digest.ts';
import type { ProjectFields, ProjectPatch } from './projects.ts';
import type { ProjectFilters, ProjectReadErrors, ProjectReadPolicy } from './project-reader.ts';
import { workspaceProjects, type ProjectPolicy } from './project-workflow.ts';

declare module 'cordis' {
  interface Context {
    workspaceProjectPolicy: {
      errors: ProjectReadErrors;
      read: ProjectReadPolicy<never, ProjectFilters, never, Json, Json>;
      write: ProjectPolicy<never, Json>;
    };
  }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['workspaceProjectPolicy', 'publishingDatabase', 'publishingDataAccess'],
  operations: defineOperations<never>()(ctx => {
    const { publishingDataAccess: data, publishingDatabase: db, workspaceProjectPolicy: policy } = ctx;
    return {
      unavailable: policy.errors.missing,
      directory: data.projects.directory(db, policy.errors, policy.read),
      commands: workspaceProjects(data, db, policy.write),
    };
  }, {
    listProjects: scope => participantOperation(scope.unavailable, ({ query }, actor) =>
      scope.directory.page(actor, { ...query, q: typeof query.query === 'string' ? query.query : undefined })),
    getProject: scope => participantOperation(scope.unavailable, ({ path }, actor) => scope.directory.detail(actor, String(path.projectId), {})),
    createProject: scope => participantOperation(scope.unavailable, ({ body }, actor, key) => scope.commands.create(actor, body as ProjectFields, key)),
    updateProject: scope => participantOperation(scope.unavailable,
      ({ path, body }, actor, key) => scope.commands.update(actor, String(path.projectId), body as ProjectPatch, key)),
  }),
});
