import { randomBytes } from 'node:crypto';
import { definePlugin } from '../../sdk/src/sdk.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import type { PublishingCollections } from '../../publication/src/collections.ts';
import type { WorkingGroups } from '../../workspace/src/working-groups.ts';
import type { PublishingBooks } from './publishing-editions.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import type {} from '../../runtime/src/database.ts';
import { listCursor } from './scoped-query.ts';
import { loadWorkspaceSearchSources, pageWorkspaceTitles, workspaceSearchMatcher } from './workspace-search.ts';

const invalid = () => new PublishingError(400, 'This page link does not match the current filters.');

function publishingSearch(secret: string, groups: WorkingGroups, books: PublishingBooks, collections: PublishingCollections) {
  function paginate<T extends { id: string; title: string }>(rows: T[], scope: unknown[], cursor?: string) {
    const codec = listCursor(secret, JSON.stringify(scope), invalid);
    return pageWorkspaceTitles(rows, 20, codec, cursor);
  }
  return {
    async workspace(actor: Actor, query: string, group?: string, cursor?: string) {
      const visible = await groups.groups(actor);
      if (group && !visible.some(item => item.id === group)) throw new PublishingError(404, 'Working group unavailable.');
      const scoped = visible.filter(item => !group || item.id === group);
      const entries = await loadWorkspaceSearchSources(scoped.map(item => async () =>
        (await books.groupEditions(actor, item.id)).map(edition => ({ ...edition, group: item.name }))));
      const matchesQuery = workspaceSearchMatcher(query);
      const matches = entries.filter(item => matchesQuery(item.title, item.markdown));
      return { ...paginate(matches, [actor.id, scoped.map(item => [item.id, item.role]), query], cursor), groups: visible };
    },
    async library(query: string, cursor?: string) {
      const matchesQuery = workspaceSearchMatcher(query);
      const entries = (await collections.publicLibrary()).filter(item => matchesQuery(item.title));
      return paginate(entries.map(item => ({ ...item, id: item.slug })), ['public', query], cursor);
    },
  };
}

declare module 'cordis' { interface Context { publishingSearch: ReturnType<typeof publishingSearch>; } }
export default definePlugin({
  catalogScoped: true,
  provides: ['publishingSearch'],
  inject: ['publishingDatabase','publishingWorkingGroups','publishingBooks','publishingCollections'],
  migrations: ['./../../../config/postgres/migrations/005_publishing_search.sql'],
  async apply(ctx) {
    const { rows: [saved] } = await ctx.publishingDatabase.query<{ key: string }>(`INSERT INTO publishing_search_keys (key)
      VALUES ($1) ON CONFLICT (singleton) DO UPDATE SET key=publishing_search_keys.key RETURNING key`, [randomBytes(32).toString('hex')]);
    ctx.provide('publishingSearch', publishingSearch(saved!.key, ctx.publishingWorkingGroups, ctx.publishingBooks, ctx.publishingCollections));
  },
});
