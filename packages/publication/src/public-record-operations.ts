import type { PoolClient } from 'pg';
import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import type { PageErrors } from '../../workspace/src/paging.ts';
import type { OperationInput } from '../../runtime/src/operations.ts';
import { workspacePublicPack, type PackReference, type PublicPackEntry, type PublicShelf } from './public-pack.ts';

type Entry = PublicPackEntry & { id: string; withdrawn: boolean };
type Book = { slug: string; kind: string; documentType: string | null; title: string; summary: string };
type Snapshot<Record extends Entry, View extends Book> = {
  current: Map<string, Record>;
  eligible: Record[];
  project(entry: Record, exact: boolean): View;
};

export type PublicRecordPolicy<Record extends Entry, View extends Book> = {
  workspaceId: string;
  shelves: readonly PublicShelf[];
  pageErrors: PageErrors;
  unavailable(): Error;
  referenceTime?(): Date | undefined;
  profile(db: PoolClient): Promise<{ name: string; publicRecordOrigin: string }>;
  snapshot(entries: Record[]): Snapshot<Record, View>;
  facets(query: OperationInput['query']): unknown[];
  includes(query: OperationInput['query'], indexed: ReadonlyMap<string, View>): (entry: View) => boolean;
  card(book: View & { publishedAt: string }): object;
  exact(book: View, entry: Record, earlier?: Record): View;
  references(book: View): PackReference[];
};

async function mountPublicRecords(ctx: import('cordis').Context) {
  const { publicRecordPolicy: policy, publishingDatabase: pool, publishingDataAccess: { reader, workspaces } } = ctx;
  const workspace = policy.workspaceId;
  const signCursor = await workspaces.workspaceCursorSigner(pool, workspace, policy.pageErrors);
  const load = (db: Pick<PoolClient, 'query'>, slug?: string) => reader.loadPublicationSnapshot(db, workspace, policy.snapshot, slug);
  const pack = workspacePublicPack({
    shelves: policy.shelves,
    referenceTime: policy.referenceTime,
    async load(db) {
      const snapshot = await load(db);
      return {
        ...snapshot,
        project(entry, exact) {
          const edition = snapshot.project(entry, exact);
          return { ...entry.edition, ...edition, references: policy.references(edition) };
        },
      };
    },
    read: (db, entry) => reader.readPublishedMarkdown(db, workspace, entry.id),
  });
  return { policy, pool, reader, workspace, signCursor, load, pack };
}

declare module 'cordis' {
  interface Context {
    publicRecordPolicy: PublicRecordPolicy<Entry, Book>;
    workspacePublicRecords: Awaited<ReturnType<typeof mountPublicRecords>>;
  }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['publicRecordPolicy', 'publishingDataAccess', 'publishingDatabase'],
  provides: ['workspacePublicRecords'],
  async apply(ctx) { ctx.provide('workspacePublicRecords', await mountPublicRecords(ctx)); },
  operations: defineOperations<never>()(ctx => ctx.workspacePublicRecords, {
    listPublicRecords: ({ policy, pool, reader, workspace, signCursor, load }) => async ({ query }) => {
      const snapshot = await load(pool);
      return reader.pagePublicSnapshot(snapshot, workspace, query, {
        signCursor, facets: policy.facets(query), shelves: policy.shelves,
        project: entry => snapshot.project(entry, false),
        includes: bySlug => policy.includes(query, bySlug), card: policy.card,
      });
    },
    previewPublicKnowledgeExport: ({ pack, pool }) => ({ query }) => pack.preview(pool, query.shelves as string[] | undefined),
    downloadPublicKnowledgeExport: ({ pack, pool, policy }) => ({ query }) => pack.download(pool, policy.profile, query.shelves as string[] | undefined),
    getPublicRecord: ({ policy, pool, reader, load }) => async ({ path, query }) => {
      const slug = String(path.slug);
      const snapshot = await load(pool, slug);
      const version = typeof query.versionId === 'string' ? query.versionId : undefined;
      return reader.projectPublicEdition(snapshot, slug, version, (entry, exact, earlier) =>
        policy.exact(snapshot.project(entry, exact), entry, earlier), policy.unavailable);
    },
  }),
});
