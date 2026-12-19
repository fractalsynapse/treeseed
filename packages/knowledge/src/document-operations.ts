import { definePlugin, defineOperations } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import type { DocumentOperationPolicy } from './document-operation-policy.ts';

declare module 'cordis' {
  interface Context { documentOperationPolicy: DocumentOperationPolicy<never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['documentOperationPolicy'],
  operations: defineOperations<never>()(ctx => ctx.documentOperationPolicy, {
    listDocuments: scope => participantOperation(scope.unavailable, ({ query }, actor) => scope.list(actor, query)),
    createDocument: scope => participantOperation(scope.unavailable,
      ({ body, header }, actor) => scope.create(actor, body, String(header['Idempotency-Key']))),
    getDocument: scope => participantOperation(scope.unavailable,
      ({ path, query }, actor) => scope.read(actor, String(path.documentId), query.versionId ? String(query.versionId) : undefined)),
    createDocumentVersion: scope => participantOperation(scope.unavailable,
      ({ path, body, header }, actor) => scope.revise(actor, String(path.documentId), body, String(header['Idempotency-Key']))),
    listDocumentVersions: scope => participantOperation(scope.unavailable,
      ({ path, query }, actor) => scope.editions(actor, String(path.documentId), Number(query.limit ?? 30),
        typeof query.cursor === 'string' ? query.cursor : undefined)),
    compareDocumentVersions: scope => participantOperation(scope.unavailable,
      ({ path, query }, actor) => scope.compare(actor, String(path.documentId), String(path.versionId),
        typeof query.baseVersionId === 'string' ? query.baseVersionId : undefined)),
    getDocumentVersion: scope => participantOperation(scope.unavailable,
      ({ path }, actor, _key, channel) => scope.exact(actor, String(path.documentId), String(path.versionId), channel)),
  }),
});
