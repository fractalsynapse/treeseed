import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import type { OperationInput } from '../../runtime/src/operations.ts';

export type PublicRecordOperations = {
  list(query: OperationInput['query']): unknown;
  previewExport(shelves: unknown): unknown;
  downloadExport(shelves: unknown): unknown;
  read(slug: string, version?: string): unknown;
};

declare module 'cordis' {
  interface Context { publicRecordPolicy: PublicRecordOperations; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['publicRecordPolicy'],
  operations: defineOperations<never>()(ctx => ctx.publicRecordPolicy, {
    listPublicRecords: scope => ({ query }) => scope.list(query),
    previewPublicKnowledgeExport: scope => ({ query }) => scope.previewExport(query.shelves),
    downloadPublicKnowledgeExport: scope => ({ query }) => scope.downloadExport(query.shelves),
    getPublicRecord: scope => ({ path, query }) => scope.read(String(path.slug), typeof query.versionId === 'string' ? query.versionId : undefined),
  }),
});
