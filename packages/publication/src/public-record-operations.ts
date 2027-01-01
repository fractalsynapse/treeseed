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
  packKinds?: readonly string[];
  largeFields?: readonly string[];
  pageErrors: PageErrors;
  unavailable(): Error;
  mayPublish?(db: Pick<PoolClient,'query'>): Promise<boolean>;
  referenceTime?(): Date | undefined;
  profile(db: PoolClient): Promise<{ name: string; publicRecordOrigin: string }>;
  snapshot(entries: (Record & { slug: string })[]): Snapshot<Record, View>;
  facets(query: OperationInput['query']): unknown[];
  includes(query: OperationInput['query'], indexed: ReadonlyMap<string, View>): (entry: View) => boolean;
  card(book: View & { publishedAt: string }): object;
  exact(book: View, entry: Record, earlier?: Record): View;
  references(book: View): PackReference[];
  readMarkdown?(db: PoolClient, id: string): Promise<string>;
  packIntro?(book: View): string | undefined;
  omitManifestFields?: readonly string[];
};

async function mountPublicRecords(ctx: import('cordis').Context) {
  const { publicRecordPolicy: policy, publishingDatabase: pool, publishingDataAccess: { reader, workspaces } } = ctx;
  const workspace = policy.workspaceId;
  const signCursor = await workspaces.workspaceCursorSigner(pool, workspace, policy.pageErrors);
  const load = async (db: Pick<PoolClient, 'query'>, slug?: string) => policy.mayPublish && !await policy.mayPublish(db)
    ? policy.snapshot([]) : reader.loadPublicationSnapshot(db, workspace, policy.snapshot, slug, policy.largeFields);
  const pack = workspacePublicPack({
    shelves: policy.shelves,
    kinds: policy.packKinds,
    referenceTime: policy.referenceTime,
    omitManifestFields: policy.omitManifestFields,
    async load(db) {
      const snapshot = await load(db);
      return {
        ...snapshot,
        project(entry, exact) {
          const edition = snapshot.project(entry, exact);
          return { ...entry.edition, ...edition, references: policy.references(edition), introMarkdown: policy.packIntro?.(edition) };
        },
      };
    },
    read: (db, entry) => policy.readMarkdown?.(db, entry.id) ?? reader.readPublishedMarkdown(db, workspace, entry.id),
  });
  async function get(slug: string, exactAddress?: string) {
    const snapshot = await load(pool, slug);
    return reader.projectPublicEdition(snapshot, slug, exactAddress, (entry, exact, earlier) =>
      policy.exact(snapshot.project(entry, exact), entry, earlier), policy.unavailable);
  }
  async function current() {
    const snapshot = await load(pool);
    return reader.livePublicEditions(snapshot).map(entry => snapshot.project(entry, false));
  }
  return { policy, pool, reader, workspace, signCursor, load, pack, get, current };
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
    getPublicRecord: ({ get }) => ({ path, query }) =>
      get(String(path.slug), typeof query.versionId === 'string' ? query.versionId : undefined),
  }),
});
