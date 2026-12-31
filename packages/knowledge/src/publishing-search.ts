import { randomBytes } from 'node:crypto';
import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import type { PublishingAgent } from '../../access/src/publishing-agent-access.ts';
import type { PublishingCollections } from '../../publication/src/collections.ts';
import type { WorkingGroups } from '../../workspace/src/working-groups.ts';
import type { Context } from 'cordis';
import type { Edition, PublishingBooks } from './publishing-editions.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import { publishingOrigin } from '../../runtime/src/config.ts';
import type {} from '../../runtime/src/database.ts';
import { listCursor } from './scoped-query.ts';
import { loadWorkspaceSearchSources, pageWorkspaceTitles, workspaceSearchMatcher } from './workspace-search.ts';
import { renderBookMarkdown } from './reader.ts';
import { bookAnchor, editionCitation, publicReleasePath, sectionAnchor, workspaceEditionPath } from './publishing-references.ts';

const invalid = () => new PublishingError(400, 'This page link does not match the current filters.');
const publicUnavailable = () => new PublishingError(404, 'This release or section is unavailable.');
export type EditionVersions = 'all' | 'latest' | 'earlier';
export type PublishingDiscoveryHit = {
  kind: 'collection' | 'edition'; title: string; url: string; status: 'published' | 'latest' | 'earlier' | 'granted';
  collection?: string; slug?: string; group?: string; groupId?: string; bookId?: string; edition?: string; number?: number;
  section?: string; sectionTitle?: string; excerpt?: string; release?: string; grantId?: string;
};
type Result = PublishingDiscoveryHit & { id: string };
type SelectedEdition = Edition & { group?: string; groupId?: string; grantId?: string };

function matchesPassage(markdown: string, query: string) {
  if (!query) return;
  const phrase = query.replace(/\s+/g, ' ').toLocaleLowerCase('en');
  for (const passage of renderBookMarkdown(markdown).passages) {
    const display = passage.text.replace(/\s+/g, ' ');
    const position = display.toLocaleLowerCase('en').indexOf(phrase);
    if (position < 0) continue;
    const start = Math.max(0, position - 55);
    const end = Math.min(display.length, position + phrase.length + 95);
    return { section: passage.id, sectionTitle: passage.title,
      excerpt: (start ? '…' : '') + display.slice(start, end).trim() + (end < display.length ? '…' : '') };
  }
}

function editionMatch(book: SelectedEdition, query: string, address: string, status: PublishingDiscoveryHit['status'],
  release?: { id: string; title: string; slug: string }) {
  const passage = matchesPassage(book.markdown, query);
  if (!passage && !workspaceSearchMatcher(query)(book.title)) return;
  const url = passage ? address + '#' + sectionAnchor(book.id, passage.section)
    : release ? address + '#' + bookAnchor(book.id) : address;
  return { id: (release?.id ?? 'workspace') + ':' + book.id, kind: 'edition' as const, title: book.title, url, status,
    number: book.number, edition: book.id, bookId: book.book_id,
    ...(book.group && { group: book.group }), ...(book.groupId && { groupId: book.groupId }),
    ...(book.grantId && { grantId: book.grantId }),
    ...(release && { release: release.id, collection: release.title, slug: release.slug }), ...passage };
}

function publicationSearch(secret: string, groups: WorkingGroups, books: PublishingBooks, collections: PublishingCollections,
  agentAccess: () => Context['publishingAgentAccess'] | undefined, origin: URL) {
  function paginate(rows: Result[], scope: unknown[], cursor?: string) {
    if (cursor && cursor.length > 2048) throw invalid();
    const codec = listCursor(secret, JSON.stringify(scope), invalid);
    const { items, nextCursor } = pageWorkspaceTitles(rows, 20, codec, cursor);
    return { items: items.map(({ id: _order, ...hit }) => hit), nextCursor };
  }

  async function publicMatches(query: string) {
    const matches: Result[] = [];
    if (!query) return (await collections.publicLibrary()).map(item => ({
      id: item.slug, kind: 'collection' as const, title: item.title, url: '/read/' + item.slug, status: 'published' as const,
    }));
    for (const release of await collections.currentCollectionEditions()) {
      const exact = publicReleasePath(release.slug, release.id);
      if (workspaceSearchMatcher(query)(release.title)) matches.push({
        id: release.slug, kind: 'collection', title: release.title, url: exact, status: 'published', release: release.id, slug: release.slug,
      });
      for (const book of release.manifest ?? []) {
        const hit = editionMatch(book, query, exact, 'published', release);
        if (hit) matches.push(hit);
      }
    }
    return matches;
  }

  async function releaseResolution(slug: string, releaseId?: string) {
    const release = await collections.publicRelease(slug, releaseId);
    const address = publicReleasePath(slug, release.id);
    const history = await collections.publicVersions(slug);
    const versions = history.map(record => ({
      release: record.id, title: record.title, publishedAt: record.publishedAt.toISOString(),
      url: new URL(publicReleasePath(slug, record.id), origin).href, current: record.current,
    }));
    const selected = versions.find(item => item.release === release.id);
    if (!selected) throw publicUnavailable();
    return { release: selected, versions, editions: release.manifest.map(edition => ({
      edition: edition.id, bookId: edition.book_id, title: edition.title, number: edition.number,
      url: new URL(address + '#' + bookAnchor(edition.id), origin).href,
      sections: renderBookMarkdown(edition.markdown).passages.map(part => ({
        section: part.id, title: part.title, url: new URL(address + '#' + sectionAnchor(edition.id, part.id), origin).href,
      })),
    })) };
  }

  async function releasePassage(slug: string, releaseId: string, editionId: string, sectionId: string) {
    const release = await collections.publicRelease(slug, releaseId);
    const edition = release.manifest.find(item => item.id === editionId);
    const section = edition && renderBookMarkdown(edition.markdown).passages.find(part => part.id === sectionId);
    if (!edition || !section) throw publicUnavailable();
    const url = new URL(publicReleasePath(slug, release.id) + '#' + sectionAnchor(edition.id, section.id), origin).href;
    const publishedAt = release.created_at.toISOString();
    return { release: release.id, collection: release.title, publishedAt, edition: edition.id,
      bookTitle: edition.title, number: edition.number, section: section.id, sectionTitle: section.title,
      text: section.text, url, citation: editionCitation(edition, url, { title: release.title, publishedAt }, section.title) };
  }

  return {
    async workspace(actor: Actor, query: string, group?: string, cursor?: string, scope = 'workspace', versions: EditionVersions = 'all') {
      const visible = await groups.groups(actor);
      if (group && !visible.some(item => item.id === group)) throw new PublishingError(404, 'Working group unavailable.');
      const scoped = visible.filter(item => !group || item.id === group);
      const entries = scope === 'public' ? [] : await loadWorkspaceSearchSources(scoped.map(item => async () =>
        (await books.groupEditions(actor, item.id)).map(edition => ({ ...edition, group: item.name, groupId: item.id }))));
      const latest = highestEditions(entries);
      const matches: Result[] = [];
      for (const item of entries) {
        const status = latest.get(item.book_id) === item.number ? 'latest' : 'earlier';
        if (versions !== 'all' && status !== versions) continue;
        const match = editionMatch(item, query, workspaceEditionPath(item.book_id, item.id), status);
        if (match) matches.push(match);
      }
      if (scope !== 'workspace') matches.push(...await publicMatches(query));
      return { ...paginate(matches, ['browser', actor.id, scoped.map(item => [item.id, item.role]), query, scope, versions], cursor),
        groups: visible };
    },

    async library(query: string, cursor?: string) {
      return paginate(await publicMatches(query), ['public', query], cursor);
    },

    async agent(actor: PublishingAgent | null, query: string, scope: string, versions: EditionVersions, group?: string, cursor?: string) {
      if (!query.trim()) throw new PublishingError(400, 'Enter a search phrase.');
      if (scope === 'public') {
        const page = paginate(await publicMatches(query), ['mcp-public', query], cursor);
        return { ...page, items: page.items.map(item => ({ ...item, url: new URL(item.url, origin).href })) };
      }
      const access = agentAccess();
      if (actor?.kind !== 'agent' || !access) throw new PublishingError(403, 'Workspace search requires an enrolled agent.');
      const editions = await access.searchableEditions(actor, group);
      const latest = highestEditions(editions);
      const matches: Result[] = [];
      for (const edition of editions) {
        const isLatest = latest.get(edition.book_id) === edition.number;
        if (versions !== 'all' && (versions === 'latest') !== isLatest) continue;
        const hit = editionMatch(edition, query, new URL(workspaceEditionPath(edition.book_id, edition.id), origin).href, 'granted');
        if (hit) matches.push(hit);
      }
      return paginate(matches, ['mcp-workspace', actor.subject, actor.client, actor.sponsor, query, group ?? '', versions,
        editions.map(item => [item.id, item.grantId])], cursor);
    },

    releaseResolution, releasePassage,
  };
}

function highestEditions(entries: readonly Edition[]) {
  const latest = new Map<string, number>();
  for (const item of entries) if (item.number > (latest.get(item.book_id) ?? 0)) latest.set(item.book_id, item.number);
  return latest;
}

declare module 'cordis' { interface Context { publishingSearch: ReturnType<typeof publicationSearch>; } }
export default definePlugin({
  catalogScoped: true,
  provides: ['publishingSearch'],
  inject: ['publishingDatabase','publishingWorkingGroups','publishingBooks','publishingCollections'],
  migrations: ['./../../../config/postgres/migrations/005_publishing_search.sql'],
  operations: defineOperations<PublishingAgent>()(ctx => ctx.publishingSearch, {
    searchKnowledge: search => ({ query }, actor, channel) => {
      if (channel !== 'mcp') throw publicUnavailable();
      return search.agent(actor, String(query.q).trim(), String(query.scope ?? 'public'), (query.versions ?? 'all') as EditionVersions,
        query.group as string | undefined, query.cursor as string | undefined);
    },
    resolvePublicRelease: search => ({ path, query }, _actor, channel) => {
      if (channel !== 'mcp') throw publicUnavailable();
      return search.releaseResolution(String(path.slug), query.release as string | undefined);
    },
    getReleasePassage: search => ({ path }, _actor, channel) => {
      if (channel !== 'mcp') throw publicUnavailable();
      return search.releasePassage(String(path.slug), String(path.release), String(path.edition), String(path.section));
    },
  }),
  async apply(ctx) {
    const { rows: [saved] } = await ctx.publishingDatabase.query<{ key: string }>(`INSERT INTO publishing_search_keys (key)
      VALUES ($1) ON CONFLICT (singleton) DO UPDATE SET key=publishing_search_keys.key RETURNING key`, [randomBytes(32).toString('hex')]);
    ctx.provide('publishingSearch', publicationSearch(saved!.key, ctx.publishingWorkingGroups, ctx.publishingBooks,
      ctx.publishingCollections, () => ctx.get('publishingAgentAccess'), publishingOrigin()));
  },
});
