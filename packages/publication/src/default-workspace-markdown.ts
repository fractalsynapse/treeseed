import { definePlugin } from '../../sdk/src/sdk.ts';
import { readProductContracts } from '../../runtime/src/profile.ts';
import { publishingOrigin } from '../../runtime/src/config.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import { publishingDocumentSnapshot, workspaceEditionPath } from '../../knowledge/src/default-document-policy.ts';
import type { DocumentActor } from '../../knowledge/src/document-operation-policy.ts';
import type { WorkspaceMarkdownPolicy } from './markdown-operations-plugin.ts';
import { workspaceMarkdown, workspaceMarkdownSelection } from './workspace-markdown.ts';

type Actor = DocumentActor & { capabilities: string[] };
const unavailable = () => new PublishingError(404, 'Export unavailable.');

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  inject: ['publishingDocumentVersions', 'publishingDataAccess'],
  provides: ['workspaceMarkdownPolicy'],
  apply(ctx) {
    const { publishingDocumentVersions: versions, publishingDataAccess: data } = ctx;
    const origin = publishingOrigin();
    const { catalogs, catalogFragments, routes } = ctx.treeseedProfile;
    const root = routes.find(route => route.id === 'knowledge')?.pattern ?? '/work/knowledge';
    const download = catalogs && readProductContracts(catalogs, catalogFragments).operations.get('downloadKnowledgeExport')?.path;
    const endpoint = download?.startsWith('/api/') ? download : '/api' + (download ?? '/knowledge/exports/{exportId}/file');
    type Snapshot = Awaited<ReturnType<typeof publishingDocumentSnapshot>>;
    type Book = NonNullable<ReturnType<Snapshot['books']['get']>>;
    type Edition = NonNullable<ReturnType<Snapshot['effective']>>;
    const policy: WorkspaceMarkdownPolicy<Actor> = {
      ...workspaceMarkdownSelection<Actor, Book, Edition, Snapshot>(data, {
        async snapshot(db, actor, at) {
          const snapshot = await publishingDocumentSnapshot(versions, db, actor, at);
          return { ...snapshot, effective: id => snapshot.effective(id) ?? snapshot.history(id)[0] };
        },
        unavailable, missingEdition: unavailable,
        empty: () => new PublishingError(422, 'There are no readable editions to export.'),
        entry: (snapshot, book, edition) => ({ documentId: book.id, versionId: edition.id, title: edition.content.title,
          effectiveAt: edition.effectiveAt?.toISOString() ?? edition.created_at ?? snapshot.at.toISOString(),
          citationUri: new URL(workspaceEditionPath(book.id, edition.id), origin).href }),
        async render(_db, snapshot, entries, title) {
          return workspaceMarkdown(title, snapshot.at, entries.map(({ entry, edition }) => ({
            entry, number: edition.number, body: edition.content.bodyMarkdown, details: [],
          })));
        },
      }),
      authorize(actor) { if (!actor.capabilities.includes('knowledge:export')) throw unavailable(); },
      filenamePrefix: 'treeseed', unavailable, referenceTime: () => undefined,
      idempotencyConflict: message => new PublishingError(409, message),
      receipt: base => ({ ...base, previewPath: root + '?' + new URLSearchParams({ export: base.exportId }),
        downloadPath: endpoint.replace('{exportId}', encodeURIComponent(base.exportId)) }),
    };
    ctx.provide('workspaceMarkdownPolicy', policy as unknown as typeof ctx.workspaceMarkdownPolicy);
  },
});
