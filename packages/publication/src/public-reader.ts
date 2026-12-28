import { readReleaseTimeline } from './releases.ts';
import { keysetPage, matchesQuery } from '../../knowledge/src/scoped-query.ts';
import type { workspaceCursorSigner } from '../../workspace/src/paging.ts';

type EditionAddress = { slug: string; versionId: string | null; bodyMarkdown?: string };
type Entry = { id: string; publishedAt: string; withdrawn: boolean; edition: EditionAddress };
type Timeline = Parameters<typeof readReleaseTimeline>[0];

export async function loadPublicationSnapshot<Payload, Snapshot>(
  db: Timeline, workspace: string, buildSnapshot: (entries: (Payload & Omit<Entry, 'edition'> & { slug: string })[]) => Snapshot,
  bodySlug?: string, largeFields?: readonly string[], timeline: typeof readReleaseTimeline = readReleaseTimeline,
) {
  const rows = await timeline<Payload>(db, workspace, bodySlug, largeFields);
  return buildSnapshot(rows.map(row => ({
    ...row.payload, id: row.id, slug: row.slug, publishedAt: row.created_at.toISOString(), withdrawn: row.withdrawn_at !== null,
  })));
}

// The latest entry can be a withdrawal. It still holds the series address.
export function indexPublicEditions<Publication extends Entry>(entries: readonly Publication[]) {
  const current = new Map<string, Publication>();
  const eligible = entries.filter(entry => !entry.withdrawn);
  for (const entry of entries) {
    if (!current.has(entry.edition.slug)) current.set(entry.edition.slug, entry);
  }
  return { current, eligible };
}

export function resolvePublicEdition<Publication extends Entry>(
  snapshot: ReturnType<typeof indexPublicEditions<Publication>>, slug: string, exactAddress?: string,
) {
  const entry = exactAddress
    ? snapshot.eligible.find(item => item.edition.slug === slug && item.edition.versionId === exactAddress)
    : snapshot.current.get(slug);
  if (!entry || entry.withdrawn) return undefined;
  const bodyMarkdown = entry.edition.bodyMarkdown;
  if (bodyMarkdown === undefined) throw new Error('Published edition text is missing.');
  return { entry, bodyMarkdown, earlier: exactAddress ? undefined : snapshot.eligible.find(item =>
    item.id !== entry.id && item.edition.slug === slug && item.edition.versionId) };
}

export function projectPublicEdition<Publication extends Entry, View extends object>(
  snapshot: ReturnType<typeof indexPublicEditions<Publication>>, slug: string, versionId: string | undefined,
  project: (entry: Publication, exact: boolean, earlier?: Publication) => View, unavailable: () => Error,
) {
  const resolved = resolvePublicEdition(snapshot, slug, versionId);
  if (!resolved) throw unavailable();
  const { entry, bodyMarkdown, earlier } = resolved;
  return { ...project(entry, Boolean(versionId), earlier), bodyMarkdown, publishedAt: entry.publishedAt };
}

export const livePublicEditions = <Publication extends Entry>(snapshot: ReturnType<typeof indexPublicEditions<Publication>>) =>
  [...snapshot.current.values()].filter(entry => !entry.withdrawn);

export function pagePublicEditions<Book extends {
  slug: string; kind: string; documentType: string | null; title: string; summary: string;
}>(books: Book[], workspace: string, query: Record<string, unknown>, options: {
  signCursor: Awaited<ReturnType<typeof workspaceCursorSigner>>;
  facets: unknown[];
  shelves: readonly { types: readonly string[] }[];
  includes(book: Book): boolean;
}) {
  const { q, type, kind } = query;
  const filtered = books.filter(book => (!type || type === book.documentType) && (!kind || kind === book.kind)
    && options.includes(book) && matchesQuery(q ? String(q) : undefined, `${book.title} ${book.summary}`));
  const limit = Number(query.limit ?? 30);
  const cursor = options.signCursor<{ slug: string; shelf?: number }>(JSON.stringify(['public', workspace, ...options.facets, q, type, kind, limit]));
  const after = typeof query.cursor === 'string' ? cursor.decode(query.cursor) : undefined;
  const slugOrder = after !== undefined && after.shelf === undefined;
  const position = (book: Book) => {
    const shelf = book.documentType === null ? -1 : options.shelves.findIndex(({ types }) => types.some(type => type === book.documentType));
    return { slug: book.slug, ...(!slugOrder && { shelf: shelf === -1 ? options.shelves.length - 1 : shelf }) };
  };
  const compare = (left: ReturnType<typeof position>, right: ReturnType<typeof position>) =>
    (left.shelf ?? 0) - (right.shelf ?? 0) || left.slug.localeCompare(right.slug);
  return keysetPage(filtered, { position, compare, limit, after, encode: cursor.encode });
}

export function publicReaderDestination(profile: { publicReaderMode?: string; publicRecordOrigin?: string | URL } | undefined,
  path: string, query?: URLSearchParams) {
  if (profile?.publicReaderMode !== 'external' || !profile.publicRecordOrigin) return;
  const destination = new URL(path, profile.publicRecordOrigin);
  if (query) destination.search = query.toString();
  return destination.href;
}

export function pagePublicSnapshot<Publication extends Entry, Book extends {
  slug: string; kind: string; documentType: string | null; title: string; summary: string;
}, Card>(
  snapshot: ReturnType<typeof indexPublicEditions<Publication>>, workspace: string, query: Record<string, unknown>,
  options: {
    project(entry: Publication): Book;
    includes(books: ReadonlyMap<string, Book>): (book: Book) => boolean;
    card(book: Book & { publishedAt: string }): Card;
    signCursor: Awaited<ReturnType<typeof workspaceCursorSigner>>;
    facets: unknown[];
    shelves: readonly { types: readonly string[] }[];
  },
) {
  const books = livePublicEditions(snapshot).map(entry => ({ ...options.project(entry), publishedAt: entry.publishedAt }));
  const includes = options.includes(new Map(books.map(book => [book.slug, book])));
  const page = pagePublicEditions<Book & { publishedAt: string }>(books, workspace, query, { ...options, includes });
  return { items: page.items.map(options.card), nextCursor: page.nextCursor };
}
