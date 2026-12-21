import type { BookSource } from '../../../../packages/publication/src/default-record-publication.ts';
import type { DocumentEdition } from './document-types.ts';
import type { ReleasePages } from './release-types.ts';
import { hasCapability, type SharedPageClient } from './default-page-client.ts';

const date = (value: string) => new Date(value).toLocaleDateString('en', { dateStyle: 'long', timeZone: 'UTC' });
const slug = (title: string) => title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100).replace(/-$/, '');

export function defaultReleasePages(client: SharedPageClient, csrf: (request: Request) => string): ReleasePages<BookSource> {
  const { path, endpoint, read, request } = client;
  const root = path('admin-publications', '/work/administration/publications');
  const previewPath = path('publication-preview', root + '/[previewId]').replace('[previewId]', '{previewId}');
  const api = (operation: string, params?: Record<string, string>) => endpoint(operation, params) ?? '';
  const edition = (input: Request, source: BookSource) => read<DocumentEdition>(input, 'getDocumentVersion', source);
  const list: ReleasePages<BookSource>['list'] = (input, query) =>
    read<NonNullable<Awaited<ReturnType<ReleasePages<BookSource>['list']>>>>(input, 'listPublications', undefined, query);
  return {
    path: root, administration: path('administration', '/work/administration'), previewPath,
    externalOrigin: process.env.TREESEED_PUBLIC_READER_ORIGIN,
    sourceTypes: [{ id: 'document', label: 'Book edition' }], sourcePrompt: 'Choose an exact book edition.',
    addressHelp: 'The public address stays with this book.', publicViewHelp: 'Review the text before sharing it publicly.',
    publicPaths: { document: '/read/{slug}' }, documentLabels: { book: 'Book' }, unnumberedLabel: 'Public edition',
    allowed: hasCapability('publication:manage'), canWithdraw: hasCapability('publication:withdraw'), csrf,
    createEndpoint: api('createPublicationPreview'),
    withdrawEndpoint: publicationId => api('withdrawEdition', { publicationId }),
    publishEndpoint: previewId => api('publishEdition', { previewId }),
    now: () => new Date(), date, deadline: date,
    sourceFromSearch(query) {
      const documentId = query.get('documentId'); const versionId = query.get('versionId');
      return documentId && versionId ? { kind: 'document', documentId, versionId } : undefined;
    },
    sourcePath: source => '/work/knowledge/' + encodeURIComponent(source.documentId) + '/versions/' + encodeURIComponent(source.versionId),
    start: (source, address) => root + '?' + new URLSearchParams({ ...source, ...(address && { slug: address }) }),
    officialHeading: () => 'Workspace edition', caption: book => book.title,
    list,
    async history(input, id, first) {
      const all: NonNullable<Awaited<ReturnType<typeof list>>>['items'] = [];
      const seen = new Set<string>();
      let page = first ?? await list(input, new URLSearchParams({ limit: '30' }));
      while (page) {
        all.push(...page.items);
        if (!page.nextCursor || seen.has(page.nextCursor)) break;
        seen.add(page.nextCursor);
        page = await list(input, new URLSearchParams({ limit: '30', cursor: page.nextCursor }));
      }
      const selected = all.find(record => record.id === id);
      return selected && { selected, history: all.filter(record => record.source.documentId === selected.source.documentId) };
    },
    async choices(input, query, items) {
      const pinned = this.sourceFromSearch(query);
      if (pinned) {
        const selected = await edition(input, pinned);
        return { pinned: true, choices: selected ? [{ source: pinned, label: selected.title, slug: query.get('slug') ?? slug(selected.title) }] : [] };
      }
      const filters = new URLSearchParams({ types: 'book', limit: '30' });
      if (query.has('sourceCursor')) filters.set('cursor', query.get('sourceCursor')!);
      const page = await read<{ items: { id: string; versionId: string; number: number; title: string }[]; nextCursor: string | null }>(input, 'listDocuments', undefined, filters);
      return { nextCursor: page?.nextCursor, choices: (page?.items ?? []).filter(book =>
        book.versionId && !items.some(record => record.source.versionId === book.versionId)).map(book => ({
        source: { kind: 'document', documentId: book.id, versionId: book.versionId }, label: `${book.title} · Edition ${book.number}`, slug: slug(book.title),
      })) };
    },
    priority: async () => null,
    readEdition: edition,
    async preview(input, previewId) {
      const result = await request(input, 'getPublicationPreview', { previewId });
      return { status: result.status, ...(result.ok && { preview: await result.json() }) };
    },
  };
}
