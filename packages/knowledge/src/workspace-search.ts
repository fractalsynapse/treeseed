import type { Pool } from 'pg';
import { workspaceCursor, type PageErrors } from '../../workspace/src/paging.ts';
import { keysetPage, matchesQuery, type listCursor, titlePositionOrder } from './scoped-query.ts';

export type EditionFilter = 'effective' | 'draft' | 'historical' | 'any';
type Edition = { id: string; effectiveAt?: Date | null };
type Document = { id: string };
type EditionIndex<Book, Version> = {
  at: Date;
  effective(id: string): Version | undefined;
  history(id: string): Iterable<Version>;
};

export function* selectWorkspaceEditions<Book extends Document, Version extends Edition>(
  index: EditionIndex<Book, Version>, books: Iterable<Book>, filter: EditionFilter,
  matches: (book: Book, edition: Version, current: boolean) => boolean, everyEdition = false,
) {
  const current = filter === 'effective';
  for (const book of books) {
    const effective = index.effective(book.id);
    const candidates = current ? (effective ? [effective] : []) : index.history(book.id);
    for (const edition of candidates) {
      if (filter === 'draft' && edition.effectiveAt) continue;
      if (filter === 'historical' && (!edition.effectiveAt || edition.effectiveAt > index.at || edition.id === effective?.id)) continue;
      if (!matches(book, edition, current)) continue;
      yield { book, selected: edition };
      if (!everyEdition) break;
    }
  }
}

type Actor = { id: string; kind: string; workspaceId: string; teamIds: readonly string[]; grants?: unknown };
export type WorkspaceBookQuery = {
  q?: string; types?: string[]; edition?: EditionFilter; teamId?: string;
  cursor?: string; limit?: number;
};

export async function pageWorkspaceSearch<Item extends { id: string; title: string }>(
  db: Pick<Pool, 'query'>, actor: Actor, query: WorkspaceBookQuery, items: Item[], scopeName: string, errors: PageErrors, extensionFilters: readonly unknown[] = [],
) {
  const limit = query.limit ?? 30;
  const scope = JSON.stringify([
    actor.id, actor.kind, actor.workspaceId, [...actor.teamIds].sort(), query.q ?? null, [...(query.types ?? [])].sort(),
    query.edition ?? 'effective', query.teamId ?? null, ...extensionFilters, limit, scopeName, actor.grants ?? null,
  ]);
  const cursor = await workspaceCursor<{ id: string; title: string }>(db, actor.workspaceId, scope, errors);
  return pageWorkspaceTitles(items, limit, cursor, query.cursor);
}

export function pageWorkspaceTitles<Item extends { id: string; title: string }>(
  items: readonly Item[], limit: number, cursor: ReturnType<typeof listCursor>, after?: string,
) {
  return keysetPage(items, { position: ({ id, title }) => ({ id, title }), compare: titlePositionOrder,
    limit, after: after ? cursor.decode(after) : undefined, encode: cursor.encode });
}

export async function loadWorkspaceSearchSources<Item>(sources: (() => readonly Item[] | Promise<readonly Item[]>)[]) {
  return (await Promise.all(sources.map(load => load()))).flat();
}

type SearchHit = { title: string; target: { type: string; id: string }; id?: string };
export type WorkspaceSearchSelection<Item extends SearchHit = SearchHit> = {
  kind?: string;
  sources: Record<string, () => readonly Item[] | Promise<readonly Item[]>>;
  errors: PageErrors;
  filters: readonly unknown[];
};
export type WorkspaceSearchPolicy<Principal> = {
  prepare(actor: Principal, query: WorkspaceBookQuery): Promise<WorkspaceSearchSelection>;
  unavailable(): Error;
};

export function workspaceSearchMatcher(query?: string) {
  return (...fields: string[]) => matchesQuery(query, fields.join('\n'), 'en');
}

export async function mergeWorkspaceSearch<Item extends { title: string; target: { type: string; id: string }; id?: string }>(
  sources: (() => readonly Item[] | Promise<readonly Item[]>)[],
  page: (items: (Item & { id: string })[]) => Promise<{ items: (Item & { id: string })[]; nextCursor: string | null }>,
) {
  const items = (await loadWorkspaceSearchSources(sources)).map(hit => ({ ...hit, id: `${hit.target.type}:${hit.id ?? hit.target.id}` }));
  const result = await page(items);
  return { items: result.items.map(({ id: _position, ...hit }) => hit), nextCursor: result.nextCursor };
}

export function selectScopedBooks<Book extends Document & { document_type: string; team_id: string | null }, Version extends Edition>(
  index: EditionIndex<Book, Version>, books: Iterable<Book>, actor: Actor, query: WorkspaceBookQuery,
  matches: (book: Book, edition: Version, current: boolean) => boolean, unavailable: () => Error,
  everyEdition = false,
) {
  if (query.teamId && !actor.teamIds.includes(query.teamId)) throw unavailable();
  const scoped = [...books].filter(book =>
    (!query.types || query.types.includes(book.document_type)) && (!query.teamId || query.teamId === book.team_id));
  return selectWorkspaceEditions(index, scoped, query.edition ?? 'effective', matches, everyEdition);
}

export async function pageWorkspaceBooks<Item extends { id: string; title: string }>(
  db: Pick<Pool, 'query'>, actor: Actor, query: WorkspaceBookQuery, books: Item[],
  errors: PageErrors, extensionFilters: readonly unknown[],
) {
  return { ...await pageWorkspaceSearch(db, actor, query, books, 'title-id', errors, extensionFilters), total: books.length };
}

export async function searchWorkspaceSources<Item extends { title: string; target: { type: string; id: string }; id?: string }>(
  db: Pick<Pool, 'query'>, actor: Actor, query: WorkspaceBookQuery, kind: string | undefined,
  sources: Record<string, () => readonly Item[] | Promise<readonly Item[]>>, errors: PageErrors, filters: readonly unknown[],
) {
  return mergeWorkspaceSearch(Object.entries(sources).filter(([key]) => !kind || key === kind).map(([, load]) => load),
    hits => pageWorkspaceSearch(db, actor, query, hits, `workspace-search:${kind ?? 'all'}`, errors, filters));
}
