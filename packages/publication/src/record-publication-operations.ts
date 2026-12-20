import type { Pool, PoolClient } from 'pg';
import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import type { RecordPublicationPolicy, RecordReleaseEdition, RecordReleaseReader } from './record-publication.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import type {} from '../../runtime/src/database.ts';

declare module 'cordis' {
  interface Context {
    recordPublicationPolicy: RecordPublicationPolicy<never, unknown, RecordReleaseEdition,
      { source: unknown; edition: RecordReleaseEdition }, unknown, RecordReleaseReader<never, RecordReleaseEdition>>;
  }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['recordPublicationPolicy', 'publishingDatabase', 'publishingDataAccess', 'publishingReleaseService', 'publishingWorkflows'],
  operations: defineOperations<never>()(ctx => ({
    scope: ctx.publishingWorkflows.recordPublication(ctx.publishingDataAccess, ctx.publishingDatabase,
      ctx.publishingReleaseService, ctx.recordPublicationPolicy),
    unavailable: ctx.recordPublicationPolicy.unavailable,
    pool: ctx.publishingDatabase,
  }), {
    listPublications: ({ scope, unavailable }) => participantOperation(unavailable,
      ({ query }, actor) => scope.history(actor, query)),
    createPublicationPreview: ({ scope, unavailable }) => participantOperation(unavailable,
      ({ body }, actor, key) => scope.stage(actor, body as Parameters<typeof scope.stage>[1], key)),
    getPublicationPreview: ({ scope, pool, unavailable }) => participantOperation(unavailable,
      ({ path }, actor) => readPreview(pool, scope, actor, String(path.previewId))),
    publishEdition: ({ scope, unavailable }) => participantOperation(unavailable,
      ({ path, body }, actor, key) => scope.publish(actor, String(path.previewId), body as Parameters<typeof scope.publish>[2], key)),
    withdrawEdition: ({ scope, unavailable }) => participantOperation(unavailable,
      ({ path, body }, actor, key) => scope.withdraw(actor, String(path.publicationId), body as Parameters<typeof scope.withdraw>[2], key)),
  }),
});

function readPreview<Actor>(pool: Pool, scope: { preview(db: PoolClient, actor: Actor, id: string): Promise<unknown> }, actor: Actor, id: string) {
  return inTransaction(pool, async transaction => {
    await transaction.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    return scope.preview(transaction, actor, id);
  });
}
