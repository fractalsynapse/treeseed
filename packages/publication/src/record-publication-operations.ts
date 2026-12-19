import type { Pool, PoolClient } from 'pg';
import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import type { OperationInput } from '../../runtime/src/operations.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import type {} from '../../runtime/src/database.ts';

export type RecordPublicationOperations<Actor> = {
  unavailable(): Error;
  history(actor: Actor, query: OperationInput['query']): unknown;
  stage(actor: Actor, input: unknown, key: string): unknown;
  preview(db: PoolClient, actor: Actor, id: string): Promise<unknown>;
  publish(actor: Actor, id: string, input: unknown, key: string): unknown;
  withdraw(actor: Actor, id: string, input: unknown, key: string): unknown;
};

declare module 'cordis' {
  interface Context { recordPublicationPolicy: RecordPublicationOperations<never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['recordPublicationPolicy', 'publishingDatabase'],
  operations: defineOperations<never>()(ctx => ({ scope: ctx.recordPublicationPolicy, pool: ctx.publishingDatabase }), {
    listPublications: ({ scope }) => participantOperation(scope.unavailable,
      ({ query }, actor) => scope.history(actor, query)),
    createPublicationPreview: ({ scope }) => participantOperation(scope.unavailable,
      ({ body }, actor, key) => scope.stage(actor, body, key)),
    getPublicationPreview: ({ scope, pool }) => participantOperation(scope.unavailable,
      ({ path }, actor) => readPreview(pool, scope, actor, String(path.previewId))),
    publishEdition: ({ scope }) => participantOperation(scope.unavailable,
      ({ path, body }, actor, key) => scope.publish(actor, String(path.previewId), body, key)),
    withdrawEdition: ({ scope }) => participantOperation(scope.unavailable,
      ({ path, body }, actor, key) => scope.withdraw(actor, String(path.publicationId), body, key)),
  }),
});

function readPreview<Actor>(pool: Pool, scope: RecordPublicationOperations<Actor>, actor: Actor, id: string) {
  return inTransaction(pool, async transaction => {
    await transaction.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    return scope.preview(transaction, actor, id);
  });
}
