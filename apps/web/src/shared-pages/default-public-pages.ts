import type { Context } from 'cordis';
import { publishingOrigin } from '../../../../packages/runtime/src/config.ts';
import type { SharedPageContext } from './context.ts';
import type { PublicTemplatePages } from './public-library-types.ts';
import type { SharedPageClient } from './default-page-client.ts';
import type {} from '../../../../packages/publication/src/collections.ts';

type Pages = Pick<SharedPageContext, 'publicLibrary' | 'reader'>;
type ReaderBook = NonNullable<Awaited<ReturnType<Pages['reader']['read']>>>;
export const xmlCounts = { book: 'Books', document: 'Documents', edition: 'Editions', collection: 'Collections', relationship: 'Relationships' };

export function defaultPublicPages(ctx: Context, client: SharedPageClient): Pages {
  const { path, endpoint, read } = client;
  const root = path('public-record', '/');
  const publicationPath = (slug: string) => '/read/' + encodeURIComponent(slug);
  const external = process.env.TREESEED_PUBLIC_READER_ORIGIN;
  const profile = { publicRecordOrigin: external ?? publishingOrigin().origin, ...(external && { publicReaderMode: 'external' }) };
  type Entry = ReaderBook & { kind: string };
  const records = () => ctx.get('workspacePublicRecords');
  const shelves = [{ id: 'collections', title: 'Collections' }, { id: 'books', title: 'Books' }];
  return {
    publicLibrary: {
      path: root, home: '/work', signIn: path('sign-in', '/auth/sign-in'), title: 'Public library',
      introduction: 'Read published books and collections.', xmlIntroduction: 'Download an XML copy of published knowledge.', productName: 'TreeSeed',
      emptyPublishedLabel: 'No collections have been published.', pageLabel: 'Public library pages', searchLabel: 'Search the library',
      unavailableLabel: 'The public library is unavailable.', profile, filters: ['q'], shelves,
      async read(_input, filter) {
        const q = filter.get('q')?.trim().toLowerCase() ?? '';
        const entries = (await records()?.current() ?? []) as unknown as Entry[];
        const items = entries.filter(entry => entry.title.toLowerCase().includes(q)).map(entry => ({
          title: entry.title, publicPath: entry.publicPath ?? publicationPath(entry.slug),
          editionPath: entry.editionPath ?? entry.publicPath, editionNumber: entry.editionNumber ?? null, variant: entry.kind,
          label: entry.kind === 'collection' ? 'Collection' : 'Book', shelfIds: [entry.kind === 'collection' ? 'collections' : 'books'],
        }));
        return { status: 200, items, nextCursor: null };
      },
      facets: async () => [],
      preview: async (input, selected) => await read<NonNullable<Awaited<ReturnType<Pages['publicLibrary']['preview']>>>>(
        input, 'previewPublicKnowledgeXml', undefined, new URLSearchParams(selected.map(id => ['shelves', id]))) ?? null,
      scopeLabel: selected => selected.map(shelf => shelf.title).join(', ') || 'All published collections',
      ...(endpoint('listPublicKnowledgeXmlTemplates') && { templates: {
        title: 'Published XML templates', scope: 'Public template', empty: 'No templates have been published.', countLabels: xmlCounts,
        downloadPrefix: 'treeseed',
        async read(input, cursor) {
          return await read<NonNullable<Awaited<ReturnType<PublicTemplatePages['read']>>>>(
            input, 'listPublicKnowledgeXmlTemplates', undefined, cursor ? new URLSearchParams({ cursor }) : undefined) ?? null;
        },
      } satisfies PublicTemplatePages }),
    },
    reader: {
      profile, versionParameter: (path('public-version', '/read/{slug}/{release}').split('/').at(-1) ?? '{release}').slice(1, -1),
      async read(_input, slug, version): Promise<ReaderBook | undefined> {
        try {
          const edition = await records()?.get(slug, version) as Entry | undefined;
          return edition && { ...edition, editionNumber: edition.editionNumber ?? null };
        } catch (error) {
          if (error && typeof error === 'object' && 'status' in error && error.status === 404) return;
          throw error;
        }
      },
      async present(_input, book) {
        return { productName: 'TreeSeed', typeLabel: book.editionNumber === null ? 'Collection' : 'Book', quoteTitle: false, citationTitle: book.title, library: { href: root, label: 'Public library' },
          editionLinks: book.editionNumber === null ? [{ title: 'Download Markdown', path: book.editionPath + '/download' }, { title: 'Download XML', path: book.editionPath + '/download.xml' }] : [],
          relations: { relationsFirst: false, relatedLabel: 'Related records', related: [] } };
      },
    },
  };
}
