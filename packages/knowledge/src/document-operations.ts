import { definePlugin, defineOperations } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import { createWorkspaceDocument, reviseWorkspaceDocument, type EditionRevision, type NewDocument } from './document-workflow.ts';
import { compareExactEditions, pageEditionHistory } from './version-workflow.ts';
import { pageWorkspaceBooks, selectScopedBooks, type WorkspaceBookQuery } from './workspace-search.ts';
import type { OperationChannel } from '../../runtime/src/operations.ts';
import type { DocumentActor, DocumentOperationPolicy, DocumentSnapshot, IndexEdition } from './document-operation-policy.ts';

type Book = { id: string; document_type: string; team_id: string | null };
type Snapshot = DocumentSnapshot<Book, IndexEdition> & { at: Date; books: ReadonlyMap<string, Book>; history(id: string): IndexEdition[] };

declare module 'cordis' {
  interface Context {
    documentOperationPolicy: DocumentOperationPolicy<DocumentActor, Book, IndexEdition, Snapshot, unknown, { links?: unknown[] }>;
  }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['documentOperationPolicy', 'publishingWorkflows', 'publishingDataAccess', 'publishingDatabase'],
  operations: defineOperations<never>()(ctx => {
    const { documentOperationPolicy: policy, publishingDataAccess: data, publishingDatabase: pool } = ctx;
    const load = (actor: DocumentActor) => policy.snapshot(actor, policy.referenceTime() ?? new Date());
    const documents = ctx.publishingWorkflows.workspaceDocumentReader(load, policy);
    const scope = (actor: DocumentActor) => ({ workspaceId: actor.workspaceId, actorId: actor.id });
    return {
      unavailable: policy.unavailable,
      async list(actor: DocumentActor, query: WorkspaceBookQuery) {
        const snapshot = await load(actor);
        policy.list.validate(snapshot, query);
        const selected = selectScopedBooks(snapshot, snapshot.books.values(), actor, query,
          (book, edition, current) => policy.list.matches(snapshot, book, edition, query, current), policy.unavailable);
        const current = !query.edition || query.edition === 'effective';
        const items = Array.from(selected, ({ book, selected }) => policy.list.project(snapshot, book, selected, current));
        return pageWorkspaceBooks(pool, actor, query, items, policy.list.pageErrors, policy.list.filters(query));
      },
      create(actor: DocumentActor, input: NewDocument, key: string) {
        return createWorkspaceDocument(data, pool, scope(actor), input, key, policy.creation(actor, input));
      },
      revise(actor: DocumentActor, id: string, input: EditionRevision, key: string) {
        return reviseWorkspaceDocument(data, data.versions, pool, { ...scope(actor), teams: actor.teamIds }, id, input, key,
          policy.revision(actor, id, input));
      },
      editions(actor: DocumentActor, id: string, limit: number, cursor?: string) {
        return pageEditionHistory(pool, data.workspaces, data.versions, actor, id, limit, cursor, {
          async read() {
            const snapshot = await policy.snapshot(actor, new Date());
            const book = snapshot.book(id);
            return { entries: snapshot.history(id), project: edition => policy.history.project(snapshot, book, edition) };
          },
          pageErrors: policy.history.pageErrors,
        });
      },
      async compare(actor: DocumentActor, id: string, version: string, base?: string) {
        const snapshot = await policy.snapshot(actor, new Date());
        const book = snapshot.book(id);
        return compareExactEditions(data.versions, version, base, {
          exact: edition => snapshot.exact(id, edition), project: edition => policy.edition(snapshot, book, edition),
          unavailable: policy.unavailable,
        });
      },
      async read(actor: DocumentActor, id: string, version?: string) {
        const { snapshot, selected, mode, result } = await documents.read(actor, id, version);
        return { ...result, ...policy.extendRead?.(snapshot, selected, mode, result.selectedVersion) };
      },
      async exact(actor: DocumentActor, id: string, version: string, channel: OperationChannel) {
        const { snapshot, book, selected, result } = await documents.exact(actor, id, version);
        return { ...result, ...await policy.extendExact?.(actor, snapshot, book, selected, channel) };
      },
    };
  }, {
    listDocuments: scope => participantOperation(scope.unavailable, ({ query }, actor) => scope.list(actor, query)),
    createDocument: scope => participantOperation(scope.unavailable,
      ({ body, header }, actor) => scope.create(actor, body as NewDocument, String(header['Idempotency-Key']))),
    getDocument: scope => participantOperation(scope.unavailable,
      ({ path, query }, actor) => scope.read(actor, String(path.documentId), query.versionId ? String(query.versionId) : undefined)),
    createDocumentVersion: scope => participantOperation(scope.unavailable,
      ({ path, body, header }, actor) => scope.revise(actor, String(path.documentId), body as EditionRevision, String(header['Idempotency-Key']))),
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
