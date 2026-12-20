import type { Pool, PoolClient } from 'pg';
import { readSnapshot, streamMarkdown } from './export.ts';
import { livePublicEditions } from './public-reader.ts';

export type PublicShelf = { id: string; title: string; types: readonly string[] };
type EditionSummary = {
  kind: string; documentType: string | null; versionId: string | null;
  slug: string; publicPath: string; editionPath: string;
  bodyMarkdown?: string; successCriterion?: string | null;
};
export type PublicPackEntry = { edition: EditionSummary; publishedAt: string };
type ShelfEntries<T extends PublicPackEntry> = { shelf: PublicShelf; books: T[] };
export type PackReference = { path: string; title: string };
type PackBook = { title: string; versionId: string | null; editionPath: string; successCriterion?: string | null; references: PackReference[]; bodyMarkdown?: string };

export function workspacePublicPack<Book extends PublicPackEntry & { id: string; withdrawn: boolean }>(options: {
  load(client: PoolClient): Promise<{ current: Map<string, Book>; eligible: Book[]; project(entry: Book, exact: boolean): PackBook }>;
  read(client: PoolClient, entry: Book): Promise<string>;
  shelves: readonly PublicShelf[];
  referenceTime?(): Date | undefined;
}) {
  function selection(pool: Pool, shelves?: readonly string[]) {
    return readSnapshot(pool, async client => {
      const cutoff = options.referenceTime?.()
        ?? (await client.query<{ cutoff: Date }>('SELECT statement_timestamp() AS cutoff')).rows[0].cutoff;
      const snapshot = await options.load(client);
      const entries = livePublicEditions(snapshot);
      return { asOf: cutoff.toISOString(), snapshot, entries, groups: selectPublicPack(entries, options.shelves, shelves) };
    });
  }
  return {
    async preview(pool: Pool, shelves?: readonly string[]) {
      for await (const { selection: { asOf, groups } } of selection(pool, shelves)) {
        return publicPackManifest<Book['edition'], Book>(asOf, groups);
      }
      throw new Error('Public export selection is unavailable.');
    },
    download(pool: Pool, readProfile: (client: PoolClient) => Promise<{ name: string; publicRecordOrigin: string }>, shelves?: readonly string[]) {
      async function* markdown() {
        for await (const { client, selection: { asOf, snapshot, entries, groups } } of selection(pool, shelves)) {
          const { name, publicRecordOrigin } = await readProfile(client);
          yield* publicPackMarkdown({
            name, origin: publicRecordOrigin, asOf, entries, groups,
            project: entry => snapshot.project(entry, true), read: entry => options.read(client, entry),
          });
        }
      }
      return streamMarkdown(markdown());
    },
  };
}

export function selectPublicPack<T extends PublicPackEntry>(entries: T[], shelves: readonly PublicShelf[], selected?: readonly string[]) {
  const byType = new Map<string, T[]>();
  for (const entry of entries) {
    const { kind, documentType, versionId } = entry.edition;
    if (kind !== 'document' || !documentType || !versionId) continue;
    const books = byType.get(documentType) ?? [];
    books.push(entry);
    byType.set(documentType, books);
  }
  return shelves.filter(({ id }) => !selected || selected.includes(id))
    .map(shelf => ({ shelf, books: shelf.types.flatMap(type => byType.get(type) ?? [])
      .sort((left, right) => left.edition.slug.localeCompare(right.edition.slug, 'en')) }));
}

export function publicPackManifest<Summary extends EditionSummary, T extends PublicPackEntry & { edition: Summary }>(asOf: string, groups: ShelfEntries<T>[]) {
  const editions = groups.flatMap(({ books }) => books.map(({ edition, publishedAt }) => {
    const { bodyMarkdown: _text, successCriterion: _criterion, ...summary } = edition as Summary;
    return { ...summary, publishedAt };
  }));
  return { asOf, shelves: groups.map(({ shelf }) => shelf.id), documentCount: editions.length, editions };
}

const oneLine = (title: string) => title.replace(/[\r\n]+/g, ' ');

export async function* publicPackMarkdown<T extends PublicPackEntry>({ name, origin, asOf, entries, groups, project, read }: {
  name: string; origin: string; asOf: string; entries: T[]; groups: ShelfEntries<T>[];
  project(entry: T): PackBook;
  read(entry: T): Promise<string>;
}) {
  const exactPaths = new Map(entries.map(({ edition }) => [edition.publicPath, edition.editionPath]));
  yield `# ${oneLine(name)} public knowledge pack\n\nCurrent public editions as of ${asOf}.\n\n`;
  for (const { shelf, books } of groups) {
    if (!books.length) continue;
    yield `## ${shelf.title}\n\n`;
    for (const entry of books) {
      const book = project(entry);
      const related = new Map(book.references.map(({ path, title }) => [exactPaths.get(path) ?? path, title]));
      yield `### ${oneLine(book.title)}\n\nEdition ${book.versionId} · Published ${entry.publishedAt}\n\nCitation: <${new URL(book.editionPath, origin).href}>\n\n`;
      if (book.successCriterion) yield `**Success criterion**\n\n${book.successCriterion}\n\n`;
      if (related.size) {
        yield '**Related public records**\n\n';
        for (const [path, title] of related) yield `- ${oneLine(title)} · <${new URL(path, origin).href}>\n`;
        yield '\n';
      }
      yield book.bodyMarkdown ?? await read(entry);
      yield '\n\n---\n\n';
    }
  }
  if (groups.every(({ books }) => books.length === 0)) yield 'No public books in the selected shelves at this cutoff.\n';
}
