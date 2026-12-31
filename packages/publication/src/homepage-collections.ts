import type { Pool } from 'pg';
import { definePlugin } from '../../sdk/src/sdk.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import type { PublishingCollections } from './collections.ts';

type Selection = { revision: number; slugs: string[] | null };
const stale = () => new PublishingError(409, 'Homepage settings changed. Review the current collections and try again.');

function homepageCollections(pool: Pool, collections: PublishingCollections) {
  const requireAdmin = (actor: Actor) => {
    if (!actor.administrator) throw new PublishingError(403, 'Workspace administration is required.');
  };

  async function selection() {
    const { rows: [current] } = await pool.query<Selection>('SELECT revision,slugs FROM publishing_homepage_collections');
    return current!;
  }

  async function featured() {
    const { slugs } = await selection();
    if (slugs === null) return null;
    if (!slugs.length) return [];
    const available = new Map((await collections.publicLibrary()).map(item => [item.slug, item]));
    return slugs.flatMap(slug => available.get(slug) ?? []);
  }

  async function settings(actor: Actor) {
    requireAdmin(actor);
    const [{ revision, slugs }, available] = await Promise.all([selection(), collections.publicLibrary()]);
    const selected = new Set(slugs ?? []);
    const bySlug = new Map(available.map(item => [item.slug, item]));
    const ordered = [...(slugs ?? []).flatMap(slug => bySlug.get(slug) ?? []), ...available.filter(item => !selected.has(item.slug))];
    return { revision, options: ordered.map(item => ({ ...item, checked: selected.has(item.slug) })) };
  }

  async function save(actor: Actor, revision: number, slugs: string[]) {
    requireAdmin(actor);
    if (!Number.isSafeInteger(revision) || revision < 1 || new Set(slugs).size !== slugs.length) {
      throw new PublishingError(400, 'Review and select the collections in the current list.');
    }
    const available = new Set((await collections.publicLibrary()).map(item => item.slug));
    if (slugs.some(slug => !available.has(slug))) throw stale();
    const result = await pool.query(`UPDATE publishing_homepage_collections SET slugs=$1,revision=revision+1
      WHERE revision=$2`, [slugs, revision]);
    if (!result.rowCount) throw stale();
  }

  return { featured, settings, save };
}

declare module 'cordis' {
  interface Context { publishingHomepageCollections: ReturnType<typeof homepageCollections>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingDatabase', 'publishingCollections'],
  provides: ['publishingHomepageCollections'],
  appendedMigrations: ['../../../config/postgres/migrations/021_publishing_homepage_collections.sql'],
  apply(ctx) {
    ctx.provide('publishingHomepageCollections', homepageCollections(ctx.publishingDatabase, ctx.publishingCollections));
  },
});
