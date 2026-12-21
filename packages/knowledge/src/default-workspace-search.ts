import { definePlugin } from '../../sdk/src/sdk.ts';
import { unavailableWorkspaceRecord as unavailable, workspacePageErrors } from '../../workspace/src/default-directory-policy.ts';
import { publishingDocumentSnapshot, workspaceEditionPath } from './default-document-policy.ts';
import { selectScopedBooks, workspaceSearchMatcher, type WorkspaceSearchPolicy } from './workspace-search.ts';
import type { DocumentActor } from './document-operation-policy.ts';

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  provides: ['workspaceSearchPolicy'],
  inject: ['publishingDatabase', 'publishingAccess', 'publishingDocumentVersions'],
  apply(ctx) {
    const routes = ctx.treeseedProfile.routes;
    const sharedEdition = routes.find(route => route.id === 'document-version')?.pattern;
    const publishingBook = routes.find(route => route.id === 'publishing-book')?.pattern;
    const exactPath = (book: string, version: string) => {
      if (sharedEdition) return sharedEdition.replace('[documentId]', encodeURIComponent(book)).replace('[versionId]', encodeURIComponent(version));
      if (publishingBook) return publishingBook.replace('[book]', encodeURIComponent(book)) + '?' + new URLSearchParams({ edition: version });
      return workspaceEditionPath(book, version);
    };
    const policy: WorkspaceSearchPolicy<DocumentActor> = {
      unavailable,
      async prepare(actor, query) {
        const match = workspaceSearchMatcher(query.q);
        return {
          errors: workspacePageErrors, filters: [], kind: (query as typeof query & { kind?: string }).kind,
          sources: {
            book: async () => {
              const index = await publishingDocumentSnapshot(ctx.publishingDocumentVersions, ctx.publishingDatabase, actor, new Date());
              const latest = { ...index, effective: (id: string) => index.effective(id) ?? index.history(id)[0] };
              const editions = selectScopedBooks(latest, index.books.values(), actor, query,
                (_book, version) => match(version.content.title, version.content.bodyMarkdown), unavailable);
              return Array.from(editions, ({ book, selected }) => ({
                title: selected.content.title, target: { type: 'book', id: book.id }, path: exactPath(book.id, selected.id),
                caption: `Edition ${selected.number}`, teamId: book.team_id,
              }));
            },
          },
        };
      },
    };
    ctx.provide('workspaceSearchPolicy', policy);
  },
});
