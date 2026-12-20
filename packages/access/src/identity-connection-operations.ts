import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import type { OperationInput } from '../../runtime/src/operations.ts';
import type { PoolClient } from 'pg';
import { identityConnectionWorkflow, type BrokerPolicy, type IdentityConnectionChange } from './identity-connection-workflow.ts';

export type IdentityConnectionPolicy<Actor> = BrokerPolicy & {
  canCheck(actor: Actor): boolean;
  now(): Date | undefined;
  changed(db: PoolClient, actor: Actor, id: string, state: string): Promise<unknown>;
  checked(db: PoolClient, actor: Actor, id: string, passed: boolean): Promise<unknown>;
};

declare module 'cordis' {
  interface Context {
    identityConnectionPolicy: IdentityConnectionPolicy<never>;
    workspaceIdentityConnections: ReturnType<typeof mountIdentityConnections>;
  }
}

function mountIdentityConnections(ctx: import('cordis').Context) {
  const { identityConnectionPolicy: policy, publishingDataAccess: data, publishingDatabase: db } = ctx;
  const workflow = identityConnectionWorkflow(data.identityConnections, policy);
  return {
    unavailable: policy.unavailable,
    list: (actor: never, query: OperationInput['query']) => workflow.list(db, actor, query),
    options: (actor: never, id: string) => workflow.options(db, actor, id),
    change: (actor: never, id: string, change: IdentityConnectionChange, key: string) =>
      workflow.change(data, db, actor, id, change, key, (tx, record) => policy.changed(tx, actor, record.id, record.state)),
    beginCheck(actor: never, id: string) {
      if (!policy.canCheck(actor)) throw policy.unavailable();
      return workflow.beginCheck(db, actor, id);
    },
    reportCheck(actor: never, id: string, revision: number, passed: boolean) {
      if (!policy.canCheck(actor)) throw policy.unavailable();
      return workflow.reportCheck(db, actor, id, revision, passed, policy.now(), tx => policy.checked(tx, actor, id, passed));
    },
  };
}

function transition(id: IdentityConnectionChange['operation']) {
  return (scope: ReturnType<typeof mountIdentityConnections>) => participantOperation<never>(scope.unavailable, ({ path, body }, actor, key) =>
    scope.change(actor, String(path.connectionId), { operation: id, settings: body } as IdentityConnectionChange, key));
}

export default definePlugin({
  catalogScoped: true,
  inject: ['identityConnectionPolicy', 'publishingDataAccess', 'publishingDatabase'],
  provides: ['workspaceIdentityConnections'],
  apply(ctx) { ctx.provide('workspaceIdentityConnections', mountIdentityConnections(ctx)); },
  operations: defineOperations<never>()(ctx => ctx.workspaceIdentityConnections, {
    listIdentityConnections: scope => participantOperation(scope.unavailable, ({ query }, actor) => scope.list(actor, query)),
    listIdentityConnectionOptions: scope => participantOperation(scope.unavailable, ({ path }, actor) => scope.options(actor, String(path.connectionId))),
    saveIdentityConnection: transition('saveIdentityConnection'),
    verifyIdentityConnection: transition('verifyIdentityConnection'),
    disableIdentityConnection: transition('disableIdentityConnection'),
  }),
});
