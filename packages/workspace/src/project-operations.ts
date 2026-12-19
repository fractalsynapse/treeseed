import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import type { OperationInput } from '../../runtime/src/operations.ts';
import type { ProjectFields, ProjectPatch } from './projects.ts';

export type ProjectOperations<Actor> = {
  unavailable(): Error;
  list(actor: Actor, query: OperationInput['query']): unknown;
  get(actor: Actor, id: string): unknown;
  create(actor: Actor, input: ProjectFields, key: string): unknown;
  update(actor: Actor, id: string, input: ProjectPatch, key: string): unknown;
};

declare module 'cordis' {
  interface Context { workspaceProjectPolicy: ProjectOperations<never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['workspaceProjectPolicy'],
  operations: defineOperations<never>()(ctx => ctx.workspaceProjectPolicy, {
    listProjects: scope => participantOperation(scope.unavailable, ({ query }, actor) => scope.list(actor, query)),
    getProject: scope => participantOperation(scope.unavailable, ({ path }, actor) => scope.get(actor, String(path.projectId))),
    createProject: scope => participantOperation(scope.unavailable, ({ body }, actor, key) => scope.create(actor, body as ProjectFields, key)),
    updateProject: scope => participantOperation(scope.unavailable, ({ path, body }, actor, key) => scope.update(actor, String(path.projectId), body as ProjectPatch, key)),
  }),
});
