import { definePlugin } from '../../sdk/src/sdk.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import { publishingOrigin } from '../../runtime/src/config.ts';
import { standaloneWorkspaceId as workspaceId } from '../../workspace/src/working-groups.ts';
import { indexPublicEditions } from './public-reader.ts';
import type { PublicRecordPolicy } from './public-record-operations.ts';
import type { PublicPackEntry } from './public-pack.ts';
import { privateTestCopy } from '../../workspace/src/installation-test-copy.ts';
import type { Release } from './collections.ts';
import type { BookRelease } from './default-record-publication.ts';

type CollectionRecord = Pick<Release, 'title'> & Partial<Pick<Release, 'manifest' | 'markdown'>>;
type ReaderEntry = PublicPackEntry & Partial<Omit<CollectionRecord, 'title'>> & { id: string; title?: string; withdrawn: boolean };
type ReaderView = ReaderEntry['edition'] & CollectionRecord & { id: string; summary: string; publishedAt: string };
const unavailable = () => new PublishingError(404, 'Release unavailable.');

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  provides: ['publicRecordPolicy'],
  inject: ['publishingReleaseService', 'publishingDataAccess'],
  apply(ctx) {
    const policy: PublicRecordPolicy<ReaderEntry, ReaderView> = {
      workspaceId,
      shelves: [{ id: 'collections', title: 'Collections', types: ['collection'] }, { id: 'books', title: 'Books', types: ['book'] }],
      packKinds: ['collection', 'document'],
      largeFields: ['manifest', 'markdown'],
      pageErrors: { unavailable, invalidCursor: () => new PublishingError(400, 'This page link does not match the current filters.') },
      unavailable,
      mayPublish: async db => !await privateTestCopy(db),
      async profile(db) {
        const workspace = await ctx.publishingDataAccess.workspaces.readWorkspace(db, workspaceId);
        return { name: workspace?.name ?? 'TreeSeed', publicRecordOrigin: publishingOrigin().origin };
      },
      snapshot(entries) {
        const indexed = indexPublicEditions(entries.map(entry => {
          if (entry.edition?.kind === 'document') return entry;
          const publicPath = '/read/' + encodeURIComponent(entry.slug);
          return { ...entry, edition: { kind: 'collection', documentType: 'collection', slug: entry.slug, versionId: entry.id,
            publicPath, editionPath: publicPath + '/' + entry.id, bodyMarkdown: entry.markdown } };
        }));
        return { ...indexed, project: entry => ({
          ...entry.edition, id: entry.id, title: entry.title ?? (entry.edition as BookRelease['edition']).title, summary: (entry.edition as Partial<BookRelease['edition']>).summary ?? '', publishedAt: entry.publishedAt, manifest: entry.manifest,
        }) };
      },
      facets: () => [],
      includes: () => () => true,
      card: ({ id, slug, title }) => ({ id, slug, title }),
      exact: view => view,
      references: () => [],
      async readMarkdown(db, id) {
        const row = await ctx.publishingReleaseService.findRelease<CollectionRecord | BookRelease>(db, workspaceId, id);
        if (!row || row.withdrawn_at) throw unavailable();
        const markdown = 'edition' in row.payload ? row.payload.edition.bodyMarkdown : row.payload.markdown;
        if (markdown === undefined) throw unavailable();
        return markdown;
      },
    };
    ctx.provide('publicRecordPolicy', policy as unknown as typeof ctx.publicRecordPolicy);
  },
});
