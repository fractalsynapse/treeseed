import { definePlugin } from '../../sdk/src/sdk.ts';
import type {} from '../../runtime/src/database.ts';
import type {} from './public-record-operations.ts';
import type { PublishingPolicy } from './policy.ts';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Series } from './releases.ts';
import type { ReleaseService } from './release-service.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import type { PublishingBooks, Edition } from '../../knowledge/src/publishing-editions.ts';
import type {} from '../../workspace/src/publishing-notices.ts';
import type {} from './collection-proposals.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { PublishingError, recordId, titleText } from '../../runtime/src/record-input.ts';
import { editionRecords } from '../../knowledge/src/xml/edition-records.ts';
import { transferXml } from '../../knowledge/src/xml/transfer-format.ts';
import { standaloneWorkspaceId as workspaceId, type WorkingGroups, type GroupRole } from '../../workspace/src/working-groups.ts';

export type { Actor } from '../../access/src/publishing-identity.ts';
export type { Edition, SaveEdition } from '../../knowledge/src/publishing-editions.ts';
export { PublishingError, recordId, titleText } from '../../runtime/src/record-input.ts';

type Database = Pick<PoolClient, 'query'>;
export type Collection = { id: string; title: string; slug: string; group_id: string };
export type Release = { id: string; title: string; manifest: Edition[]; markdown: string; created_at: Date; withdrawn_at: Date | null };
export type CollectionDelivery = (db: PoolClient, source: Collection, release: Release) => Promise<void>;

export function collectionReleaseXml({ id, title, manifest, created_at }: Release) {
  return transferXml('current_edition', id, created_at.toISOString(), 'TreeSeed public collection',
    editionRecords(manifest, { id, title }));
}

export function publishingCollections(
  pool: Pool, policy: PublishingPolicy, releases: ReleaseService, groups: WorkingGroups, books: PublishingBooks,
  publicRecords: Pick<import('cordis').Context['workspacePublicRecords'], 'get' | 'current'>,
  deliver?: CollectionDelivery,
  notify?: CollectionDelivery,
  proposal?: (db: Database, entry: Collection, revision: number) => Promise<{ pins: string[]; warnings: string[] }>,
) {
  async function collections(actor: Actor) {
    const visibleGroups = (await groups.groups(actor)).map(group => group.id);
    const { rows } = await pool.query<Collection>(
      'SELECT * FROM tree_collections WHERE group_id = ANY($1::text[]) ORDER BY title', [visibleGroups]);
    return rows;
  }

  async function createCollection(actor: Actor, group: string, title: string, slug: string) {
    return inTransaction(pool, async db => {
      await groups.requireRole(db, actor, group, 'editor');
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 100) throw new PublishingError(400, 'Use a short slug with lowercase letters, numbers and hyphens.');
      const id = randomUUID();
      const { rowCount } = await db.query('INSERT INTO tree_collections (id, group_id, slug, title) VALUES ($1, $2, $3, $4) ON CONFLICT (slug) DO NOTHING',
        [id, group, slug, titleText(title)]);
      if (!rowCount) throw new PublishingError(409, 'That collection address is already in use.');
      return id;
    });
  }

  async function collection(actor: Actor, id: string, role: GroupRole = 'reader', db: Database = pool) {
    const { rows: [entry] } = await db.query<Collection>('SELECT * FROM tree_collections WHERE id = $1', [recordId(id)]);
    if (!entry) throw new PublishingError(404, 'Record unavailable.');
    await groups.requireRole(db, actor, entry.group_id, role);
    return entry;
  }

  async function projectRelease(actor: Actor, id: string, pins: string[], db: Database = pool) {
    const entry = await collection(actor, id, 'publisher', db);
    if (!pins.length || pins.length > 100 || new Set(pins).size !== pins.length) throw new PublishingError(400, 'Choose between 1 and 100 distinct editions.');
    const manifest = await books.pinnedEditions(db, entry.group_id, pins);
    if (manifest.length !== pins.length || new Set(manifest.map(edition => edition.book_id)).size !== manifest.length) {
      throw new PublishingError(400, 'Choose one available edition per book in the working group.');
    }
    const projected = manifest.map(({ related, ...edition }) => ({ ...edition, related: related && pins.includes(related) ? related : null }));
    if (policy.checkRelease) await policy.checkRelease({ ...actor }, { ...entry }, projected.map(edition => ({ ...edition })));
    return { entry, manifest: projected };
  }

  const scope = (actor: Actor) => ({ workspaceId, actorId: actor.id });
  type CollectionReview = { collectionId: string; pins: string[]; digest: string; canPublish: boolean; proposalRevision?: number };
  const series = ({ id, slug }: Collection, versionId: string | null): Series => ({ kind: 'collection', id, slug, versionId });

  async function readProposal(db: Database, entry: Collection, revision: number) {
    if (!proposal) throw new PublishingError(404, 'Collection proposal unavailable.');
    return proposal(db, entry, revision);
  }

  async function stageRelease(actor: Actor, id: string, pins: string[], proposalRevision?: number) {
    return inTransaction(pool, db => releases.stageReleaseReview(db, scope(actor), randomUUID(), undefined, async ({ id: reviewId }) => {
      const saved = proposalRevision === undefined ? { pins, warnings: [] }
        : await readProposal(db, await collection(actor, id, 'publisher', db), proposalRevision);
      const projection = await projectRelease(actor, id, saved.pins, db);
      const review: CollectionReview = { collectionId: id, pins: saved.pins, digest: releases.projectedReview(projection, []).digest,
        canPublish: true, proposalRevision };
      return { review, result: { ...projection, reviewId, warnings: saved.warnings } };
    }));
  }

  async function publish(actor: Actor, id: string, reviewId: string) {
    return inTransaction(pool, async db => {
      recordId(reviewId);
      const entry = await collection(actor, id, 'publisher', db);
      await releases.lockReleases(db, workspaceId);
      const review = await releases.readReviewState<CollectionReview>(db, scope(actor), reviewId);
      if (review?.preview.collectionId !== id) throw new PublishingError(404, 'Release review unavailable.');
      const result = { slug: entry.slug, id: reviewId };
      const { now } = review;
      return releases.confirmRelease({
        saved: review.preview, expiresAt: review.expires_at, now, digest: review.preview.digest, replayExpired: true,
        async existing() { return (await releases.reviewRelease(db, workspaceId, reviewId)).state === 'unpublished' ? undefined : result; },
        async project() {
          if (review.preview.proposalRevision !== undefined) await readProposal(db, entry, review.preview.proposalRevision);
          return releases.projectedReview(await projectRelease(actor, id, review.preview.pins, db), []);
        },
        async commit({ entry: reviewed, manifest }) {
          const [latest] = notify ? await releases.listReleases(db, workspaceId, { slug: reviewed.slug, limit: 1 }) : [];
          const previous = latest && await releases.findRelease<Pick<Release, 'manifest'>>(db, workspaceId, latest.id);
          const existingPins = new Set(previous?.payload.manifest?.map(edition => edition.id));
          const markdown = [`# ${reviewed.title}`, ...manifest.map(item => `## ${item.title} · Edition ${item.number}\n\n${item.markdown}`)].join('\n\n') + '\n';
          await releases.saveRelease(db, scope(actor), { id: reviewId, series: series(reviewed, reviewId), reviewId,
            projection: { title: reviewed.title, manifest, markdown }, now });
          if (notify) await notify(db, reviewed, { id: reviewId, title: reviewed.title,
            manifest: manifest.filter(edition => !existingPins.has(edition.id)), markdown, created_at: now, withdrawn_at: null });
          if (deliver) await deliver(db, reviewed, await storedRelease(db, reviewId, reviewed.slug));
          return result;
        },
        reject(reason) {
          throw new PublishingError(409, reason === 'preview_expired' ? 'This release review expired. Preview the collection again.'
            : 'The collection changed. Preview the release again.');
        },
      });
    });
  }

  async function releaseHistory(actor: Actor, id: string) {
    const entry = await collection(actor, id);
    return (await releases.listReleases(pool, workspaceId, { slug: entry.slug })).map(({ id, withdrawn_at }) => ({ id, withdrawn_at }));
  }

  async function withdrawWith(actor: Actor, id: string, releaseId: string, enqueue?: (db: PoolClient) => Promise<void>) {
    return inTransaction(pool, async db => {
      const entry = await collection(actor, id, 'publisher', db);
      await releases.lockReleases(db, workspaceId);
      const row = await releases.findRelease(db, workspaceId, recordId(releaseId));
      if (row?.slug !== entry.slug) throw new PublishingError(404, 'Release unavailable.');
      if (!row.withdrawn_at) await releases.withdrawRelease(db, scope(actor), releaseId, await releases.publicationTime(db), 'Collection withdrawn');
      await enqueue?.(db);
    });
  }

  const withdraw = (actor: Actor, id: string, releaseId: string) => withdrawWith(actor, id, releaseId);

  async function publicRelease(slug: string, id?: string) {
    const saved = await publicRecords.get(slug, id && recordId(id));
    if (saved.kind !== 'collection') throw new PublishingError(404, 'Release unavailable.');
    const { id: releaseId, title, manifest, bodyMarkdown, publishedAt } = saved as typeof saved & { id: string; manifest: Edition[] };
    return { id: releaseId, title, manifest, markdown: bodyMarkdown, created_at: new Date(publishedAt), withdrawn_at: null };
  }

  async function exportPublicRelease(slug: string, releaseId: string) {
    const release = await publicRelease(slug, recordId(releaseId));
    return { release, artifact: collectionReleaseXml(release) };
  }

  async function exportCollectionForPublisher(actor: Actor, collectionId: string, releaseId: string) {
    const source = await collection(actor, collectionId, 'publisher');
    return { collectionId: source.id, slug: source.slug, ...await exportPublicRelease(source.slug, releaseId) };
  }

  async function exportCollectionForExchange(actor: Actor, collectionId: string, releaseId: string, db: Database) {
    const source = await collection(actor, collectionId, 'publisher', db);
    if (db !== pool) await releases.lockReleases(db, workspaceId);
    const release = await storedRelease(db, releaseId, source.slug);
    return { collectionId: source.id, slug: source.slug, release, artifact: collectionReleaseXml(release) };
  }

  async function storedRelease(db: Database, releaseId: string, slug: string): Promise<Release> {
    const row = await releases.findRelease<Pick<Release, 'title' | 'manifest' | 'markdown'>>(db, workspaceId, recordId(releaseId));
    if (!row || row.slug !== slug || row.withdrawn_at || !Array.isArray(row.payload.manifest)) {
      throw new PublishingError(404, 'Release unavailable.');
    }
    return { id: row.id, ...row.payload, created_at: row.created_at, withdrawn_at: null };
  }

  async function publicLibrary() {
    return (await publicRecords.current()).filter(record => record.kind === 'collection').map(({ slug, title }) => ({ slug, title }))
      .sort((left, right) => left.title < right.title ? -1 : left.title > right.title ? 1 : 0);
  }

  async function currentCollectionEditions() {
    const { rows } = await pool.query<{ slug: string; title: string; id: string; manifest: Edition[] }>(`
      SELECT slug, id, payload->>'title' AS title, payload->'manifest' AS manifest FROM (
        SELECT DISTINCT ON (p.slug) p.slug,p.id,p.payload,p.withdrawn_at
        FROM publications p JOIN publication_series s ON s.workspace_id=p.workspace_id AND s.slug=p.slug
        WHERE p.workspace_id=$1 AND s.source_kind='collection'
        ORDER BY p.slug,p.publication_sequence DESC
      ) latest WHERE withdrawn_at IS NULL`, [workspaceId]);
    return rows;
  }

  async function publicVersions(slug: string) {
    const { rows } = await pool.query<{ id: string; title: string; publishedAt: Date; current: boolean; number: number }>(`
      SELECT id,title,"publishedAt",position=1 AS current,(total-position+1)::int AS number FROM (
        SELECT p.id,p.payload->>'title' AS title,p.created_at AS "publishedAt",p.withdrawn_at,
          row_number() OVER (ORDER BY p.publication_sequence DESC) AS position,count(*) OVER () AS total
        FROM publications p JOIN publication_series s ON s.workspace_id=p.workspace_id AND s.slug=p.slug
        WHERE p.workspace_id=$1 AND p.slug=$2 AND s.source_kind='collection'
      ) history WHERE withdrawn_at IS NULL ORDER BY position`, [workspaceId, slug]);
    return rows;
  }

  return { collections, createCollection,
    collection, stageRelease, publish, releaseHistory, withdraw, withdrawWith, publicRelease, exportPublicRelease,
    exportCollectionForPublisher, exportCollectionForExchange, publicLibrary, currentCollectionEditions, publicVersions };
}

export type PublishingCollections = ReturnType<typeof publishingCollections>;

declare module 'cordis' {
  interface Context {
    publishingCollections: PublishingCollections;
  }
}

export default definePlugin({
  provides: ['publishingCollections'],
  inject: ['publishingDatabase','publishingPolicy','publishingReleaseService','publishingWorkingGroups','publishingBooks','workspacePublicRecords'],
  apply(ctx) {
    ctx.provide('publishingCollections', publishingCollections(
      ctx.publishingDatabase, ctx.publishingPolicy, ctx.publishingReleaseService,
      ctx.publishingWorkingGroups, ctx.publishingBooks, ctx.workspacePublicRecords, undefined,
      async (db, source, release) => { await ctx.get('publishingNotices')?.queueBookUpdates(db, source, release); },
      async (db, entry, revision) => {
        const proposals = ctx.get('publishingCollectionProposals');
        if (!proposals) throw new PublishingError(404, 'Collection proposal unavailable.');
        return proposals.ready(db, entry, revision);
      }));
  },
});
