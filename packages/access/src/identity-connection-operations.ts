import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import type { OperationInput } from '../../runtime/src/operations.ts';
import type { IdentityConnectionChange } from './identity-connection-workflow.ts';

export type IdentityConnectionOperations<Actor> = {
  unavailable(): Error;
  list(actor: Actor, query: OperationInput['query']): unknown;
  options(actor: Actor, id: string): unknown;
  change(actor: Actor, id: string, change: IdentityConnectionChange, key: string): unknown;
};

declare module 'cordis' {
  interface Context { identityConnectionPolicy: IdentityConnectionOperations<never>; }
}

function transition(id: IdentityConnectionChange['operation']) {
  return (scope: IdentityConnectionOperations<never>) => participantOperation<never>(scope.unavailable, ({ path, body }, actor, key) =>
    scope.change(actor, String(path.connectionId), { operation: id, settings: body } as IdentityConnectionChange, key));
}

export default definePlugin({
  catalogScoped: true,
  inject: ['identityConnectionPolicy'],
  operations: defineOperations<never>()(ctx => ctx.identityConnectionPolicy, {
    listIdentityConnections: scope => participantOperation(scope.unavailable, ({ query }, actor) => scope.list(actor, query)),
    listIdentityConnectionOptions: scope => participantOperation(scope.unavailable, ({ path }, actor) => scope.options(actor, String(path.connectionId))),
    saveIdentityConnection: transition('saveIdentityConnection'),
    verifyIdentityConnection: transition('verifyIdentityConnection'),
    disableIdentityConnection: transition('disableIdentityConnection'),
  }),
});
