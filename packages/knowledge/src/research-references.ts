import { createHash, randomUUID } from 'node:crypto';
import type { Context } from 'cordis';
import type { Pool, PoolClient } from 'pg';
import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import type { PublishingAgent } from '../../access/src/publishing-agent-access.ts';
import type { PublishingCollections } from '../../publication/src/collections.ts';
import { publishingOrigin } from '../../runtime/src/config.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { PublishingError, recordId } from '../../runtime/src/record-input.ts';
import type { Edition } from './edition.ts';
import type { PublishingBooks } from './publishing-editions.ts';
import { bookAnchor, publicReleasePath, sectionAnchor, workspaceEditionPath } from './publishing-references.ts';
import { renderBookMarkdown } from './reader.ts';

type Locator = { edition: string; section?: string } & ({ book: string } | { slug: string; release: string });
type AgentInput = { edition: string; section?: string; slug?: string; release?: string; group?: string; grant?: string };
type ReferenceRow = { id: string; book_id: string; edition_id: string; slug: string | null; release_id: string | null; section: string | null };
const unavailable = () => new PublishingError(404, 'This reference is unavailable.');
const invalidLocator = () => new PublishingError(400, 'Choose an exact edition or section.');
const pageSize = 20;

function researchReferences(pool: Pool, books: PublishingBooks, collections: PublishingCollections,
  agentAccess: () => Context['publishingAgentAccess'] | undefined, origin: URL) {
  function describe(book: Edition, locator: Locator, collection?: string) {
    const passage = locator.section && renderBookMarkdown(book.markdown).passages.find(item => item.id === locator.section);
    if (locator.section && !passage) throw unavailable();
    const published = 'slug' in locator;
    const address = published ? publicReleasePath(locator.slug, locator.release) : workspaceEditionPath(book.book_id, book.id);
    const fragment = passage ? sectionAnchor(book.id, passage.id) : published ? bookAnchor(book.id) : '';
    return { title: book.title, number: book.number, collection, sectionTitle: passage ? passage.title : undefined,
      url: new URL(address + (fragment ? '#' + fragment : ''), origin).href };
  }

  async function publicTarget(locator: Extract<Locator, { slug: string }>) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(locator.slug) || locator.slug.length > 100) throw invalidLocator();
    const release = await collections.publicRelease(locator.slug, recordId(locator.release));
    const book = release.manifest.find(item => item.id === locator.edition);
    if (!book) throw unavailable();
    return { book, collection: release.title };
  }

  async function persist(db: Pick<PoolClient, 'query'>, owner: string, book: Edition, locator: Locator, url: string) {
    const slug = 'slug' in locator ? locator.slug : null;
    const release = 'release' in locator ? locator.release : null;
    const key = createHash('sha256').update(JSON.stringify([slug, release, book.id, locator.section ?? null])).digest('hex');
    const { rows: [row] } = await db.query<{ id: string }>(`INSERT INTO publishing_research_references
      (id,owner_id,locator_key,book_id,edition_id,slug,release_id,section) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT (owner_id,locator_key) DO UPDATE SET locator_key=EXCLUDED.locator_key RETURNING id`,
    [randomUUID(), owner, key, book.book_id, book.id, slug, release, locator.section ?? null]);
    return { reference: row!.id, edition: book.id, url, ...(locator.section && { section: locator.section }) };
  }

  async function add(actor: Actor, input: { book?: string; slug?: string; release?: string; edition: string; section?: string }) {
    const edition = recordId(input.edition);
    if (input.slug && input.release && !input.book) {
      const locator = { slug: input.slug, release: input.release, edition, section: input.section };
      const { book, collection } = await publicTarget(locator);
      return persist(pool, actor.id, book, locator, describe(book, locator, collection).url);
    }
    if (input.book && !input.slug && !input.release) {
      const locator = { book: input.book, edition, section: input.section };
      const book = await books.exactEdition(actor, input.book, edition);
      return persist(pool, actor.id, book, locator, describe(book, locator).url);
    }
    throw invalidLocator();
  }

  async function addForSponsor(agent: PublishingAgent, input: AgentInput) {
    const edition = recordId(input.edition);
    if (input.slug && input.release && !input.group && !input.grant) {
      const locator = { slug: input.slug, release: input.release, edition, section: input.section };
      const { book, collection } = await publicTarget(locator);
      const url = describe(book, locator, collection).url;
      return inTransaction(pool, async db => {
        const sponsor = await db.query('SELECT id FROM tree_users WHERE id=$1 FOR SHARE', [agent.sponsor]);
        if (!sponsor.rowCount) throw new PublishingError(403, 'The sponsor is unavailable.');
        return persist(db, agent.sponsor, book, locator, url);
      });
    }
    if (input.group && input.grant && !input.slug && !input.release) {
      const access = agentAccess();
      if (!access) throw new PublishingError(403, 'A reusable grant is required.');
      const group = recordId(input.group);
      const grant = input.grant;
      return inTransaction(pool, async db => {
        const book = await access.reusableEdition(db, agent, group, edition, grant);
        const locator = { book: book.book_id, edition, section: input.section };
        return persist(db, agent.sponsor, book, locator, describe(book, locator).url);
      });
    }
    throw invalidLocator();
  }

  async function list(actor: Actor, page: number) {
    const { rows } = await pool.query<ReferenceRow>(`SELECT id,book_id,edition_id,slug,release_id,section
      FROM publishing_research_references WHERE owner_id=$1 ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3`,
    [actor.id, pageSize + 1, (page - 1) * pageSize]);
    // Resolve each saved locator under today's visibility. The stored pointer never contains private text.
    const items = await Promise.all(rows.slice(0, pageSize).map(async row => {
      const edition = row.edition_id;
      const section = row.section ?? undefined;
      try {
        if (row.slug && row.release_id) {
          const locator = { slug: row.slug, release: row.release_id, edition, section };
          const { book, collection } = await publicTarget(locator);
          return { id: row.id, target: describe(book, locator, collection) };
        }
        const locator = { book: row.book_id, edition, section };
        const book = await books.exactEdition(actor, row.book_id, edition);
        return { id: row.id, target: describe(book, locator) };
      } catch (error) {
        if (!(error instanceof PublishingError) || (error.status !== 404 && error.status !== 403)) throw error;
        return { id: row.id, target: null };
      }
    }));
    return { items, next: rows.length > pageSize };
  }

  async function remove(actor: Actor, id: string) {
    const result = await pool.query('DELETE FROM publishing_research_references WHERE id=$1 AND owner_id=$2', [recordId(id), actor.id]);
    if (!result.rowCount) throw unavailable();
  }

  return { add, addForSponsor, list, remove };
}

declare module 'cordis' {
  interface Context { publishingResearchReferences: ReturnType<typeof researchReferences>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingDatabase', 'publishingBooks', 'publishingCollections'],
  provides: ['publishingResearchReferences'],
  appendedMigrations: ['../../../config/postgres/migrations/020_publishing_research_references.sql'],
  operations: defineOperations<PublishingAgent>()(ctx => ctx.publishingResearchReferences, {
    saveResearchReference: service => (input, agent, channel) => {
      if (channel !== 'mcp' || agent?.kind !== 'agent') throw new PublishingError(403, 'An enrolled agent is required.');
      return service.addForSponsor(agent, input.body as AgentInput);
    },
  }),
  apply(ctx) {
    ctx.provide('publishingResearchReferences', researchReferences(ctx.publishingDatabase, ctx.publishingBooks,
      ctx.publishingCollections, () => ctx.get('publishingAgentAccess'), publishingOrigin()));
  },
});
