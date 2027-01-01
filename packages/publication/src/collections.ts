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
import { publicReleasePath } from '../../knowledge/src/publishing-references.ts';
import type {} from '../../knowledge/src/publishing-evidence.ts';
import { privateTestCopy } from '../../workspace/src/installation-test-copy.ts';
import { collectionPublicProjection, collectionReleaseXml } from './collection-public-projection.ts';
import type { PublicReleaseSnapshot, ReleaseReceipt } from './collection-release-contract.ts';
import { standaloneWorkspaceId as workspaceId, type WorkingGroups, type GroupRole } from '../../workspace/src/working-groups.ts';

export type { Actor } from '../../access/src/publishing-identity.ts';
export type { Edition, SaveEdition } from '../../knowledge/src/publishing-editions.ts';
export { PublishingError, recordId, titleText } from '../../runtime/src/record-input.ts';

type Database = Pick<PoolClient, 'query'>;
export type Collection = { id: string; title: string; slug: string; group_id: string };
export type Release = { id: string; title: string; manifest: Edition[]; markdown: string; created_at: Date; withdrawn_at: Date | null } &
  Partial<Pick<PublicReleaseSnapshot, 'artifactAt' | 'publicEvidence' | 'media' | 'artifacts'>>;
export type CollectionDelivery = (db: PoolClient, source: Collection, release: Release) => Promise<void>;

export { collectionReleaseXml } from './collection-public-projection.ts';

type CollectionReview = {
  collectionId: string; pins: string[]; digest: string; canPublish: boolean; proposalRevision?: number;
  snapshot?: PublicReleaseSnapshot; warnings?: string[];
};

export function publishingCollections(
  pool: Pool, policy: PublishingPolicy, releases: ReleaseService, groups: WorkingGroups, books: PublishingBooks,
  publicRecords: Pick<import('cordis').Context['workspacePublicRecords'], 'get' | 'current'>,
  deliver?: CollectionDelivery,
  notify?: CollectionDelivery,
  proposal?: (db: Database, entry: Collection, revision: number) => Promise<{ pins: string[]; warnings: string[] }>,
  evidence?: () => import('cordis').Context['publishingEvidence'] | undefined,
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

  async function projectRelease(db: Database, actor: Actor, entry: Collection, pins: string[], review: string, at: Date) {
    if (!pins.length || pins.length > 100 || new Set(pins).size !== pins.length) throw new PublishingError(400, 'Choose between 1 and 100 distinct editions.');
    const manifest = await books.pinnedEditions(db, entry.group_id, pins);
    if (manifest.length !== pins.length || new Set(manifest.map(edition => edition.book_id)).size !== manifest.length) {
      throw new PublishingError(400, 'Choose one available edition per book in the working group.');
    }
    const projected = manifest.map(({ related, ...edition }) => ({ ...edition, related: related && pins.includes(related) ? related : null }));
    if (policy.checkRelease) await policy.checkRelease({ ...actor }, { ...entry }, projected.map(edition => ({ ...edition })));
    const { rows: [head] } = await db.query<{ id: string; withdrawn: boolean }>(`
      SELECT id,withdrawn_at IS NOT NULL AS withdrawn FROM publications
      WHERE workspace_id=$1 AND slug=$2 ORDER BY publication_sequence DESC LIMIT 1`, [workspaceId, entry.slug]);
    const { snapshot, warnings } = await collectionPublicProjection(db, entry, projected, review, at, evidence?.());
    return { ...releases.projectedReview({ entry, snapshot, base: head ?? null }, []), warnings };
  }

  const scope = (actor: Actor) => ({ workspaceId, actorId: actor.id });
  const series = ({ id, slug }: Collection, versionId: string | null): Series => ({ kind: 'collection', id, slug, versionId });

  async function readProposal(db: Database, entry: Collection, revision: number) {
    if (!proposal) throw new PublishingError(404, 'Collection proposal unavailable.');
    return proposal(db, entry, revision);
  }

  async function stageIn(db: Database, actor: Actor, entry: Collection, pins: string[], proposalRevision: number | undefined,
    owner: string, id: string) {
    return releases.stageReleaseReview(db, { workspaceId, actorId: owner }, id, undefined, async ({ now, expiresAt }) => {
      const saved = proposalRevision === undefined ? { pins, warnings: [] } : await readProposal(db, entry, proposalRevision);
      const projection = await projectRelease(db, actor, entry, saved.pins, id, now);
      const { snapshot } = projection.projection;
      const warnings = proposalRevision === undefined ? projection.warnings : saved.warnings;
      const review: CollectionReview = { collectionId: entry.id, pins: saved.pins, digest: projection.digest, canPublish: true,
        proposalRevision, snapshot, warnings };
      return { review, result: { entry, ...snapshot, reviewId: id, digest: projection.digest, expiresAt, warnings } };
    });
  }

  async function stageRelease(actor: Actor, id: string, pins: string[], proposalRevision?: number) {
    return inTransaction(pool, async db => stageIn(db, actor, await collection(actor, id, 'publisher', db),
      pins, proposalRevision, actor.id, randomUUID()));
  }

  async function stageAgent(db: Database, sponsor: Actor, id: string, revision: number, owner: string, reviewId: string) {
    return stageIn(db, sponsor, await collection(sponsor, id, 'editor', db), [], revision, owner, reviewId);
  }

  async function readReview(db: Database, entry: Collection, owner: string, id: string) {
    const review = await releases.readReviewState<CollectionReview>(db, { workspaceId, actorId: owner }, recordId(id));
    if (review?.preview.collectionId !== entry.id) throw new PublishingError(404, 'Release review unavailable.');
    return review;
  }

  async function refresh(db: Database, actor: Actor, entry: Collection, id: string, preview: CollectionReview) {
    if (!preview.snapshot) throw new PublishingError(409, 'Preview this collection again to review what readers will see.');
    if (preview.proposalRevision !== undefined) await readProposal(db, entry, preview.proposalRevision);
    return projectRelease(db, actor, entry, preview.pins, id, new Date(preview.snapshot.artifactAt));
  }

  async function checkReview(db: Database, actor: Actor, entry: Collection, owner: string, id: string) {
    const review = await readReview(db, entry, owner, id);
    if (review.expired) throw new PublishingError(409, 'This release review expired. Preview the collection again.');
    if ((await refresh(db, actor, entry, id, review.preview)).digest !== review.preview.digest) {
      throw new PublishingError(409, 'The collection changed. Preview the release again.');
    }
    return review;
  }

  async function publishIn(db: PoolClient, actor: Actor, id: string, reviewId: string, owner: string, digest?: string,
    auditActor?: string): Promise<ReleaseReceipt> {
    const entry = await collection(actor, id, 'publisher', db);
    if (await privateTestCopy(db)) throw new PublishingError(403, 'Publishing is unavailable in a private test copy.');
    await releases.lockReleases(db, workspaceId);
    const review = await readReview(db, entry, owner, reviewId);
    if (digest !== undefined && digest !== review.preview.digest) throw new PublishingError(409, 'The preview binding changed. Preview the release again.');
    const result = { slug: entry.slug, id: reviewId, path: publicReleasePath(entry.slug, reviewId) };
    return releases.confirmRelease({
      saved: review.preview, expiresAt: review.expires_at, now: review.now, digest: review.preview.digest, replayExpired: true,
      async existing() { return (await releases.reviewRelease(db, workspaceId, reviewId)).state === 'unpublished' ? undefined : result; },
      project: () => refresh(db, actor, entry, reviewId, review.preview),
      async commit({ entry: reviewed, snapshot }) {
        const [latest] = notify ? await releases.listReleases(db, workspaceId, { slug: reviewed.slug, limit: 1 }) : [];
        const previous = latest && await releases.findRelease<Pick<Release, 'manifest'>>(db, workspaceId, latest.id);
        const existingPins = new Set(previous?.payload.manifest?.map(edition => edition.id));
        await releases.saveRelease(db, auditActor ? { workspaceId, actorId: auditActor } : scope(actor),
          { id: reviewId, series: series(reviewed, reviewId), reviewId, projection: snapshot, now: review.now });
        if (notify) await notify(db, reviewed, { ...snapshot, id: reviewId,
          manifest: snapshot.manifest.filter(edition => !existingPins.has(edition.id)), created_at: review.now, withdrawn_at: null });
        if (deliver) await deliver(db, reviewed, await storedRelease(db, reviewId, reviewed.slug));
        return result;
      },
      reject(reason) {
        throw new PublishingError(409, reason === 'preview_expired' ? 'This release review expired. Preview the collection again.'
          : 'The collection changed. Preview the release again.');
      },
    });
  }

  function publish(actor: Actor, id: string, reviewId: string, digest?: string) {
    return inTransaction(pool, db => publishIn(db, actor, id, reviewId, actor.id, digest));
  }

  async function releaseHistory(actor: Actor, id: string) {
    const entry = await collection(actor, id);
    return (await releases.listReleases(pool, workspaceId, { slug: entry.slug })).map(({ id, withdrawn_at }) => ({ id, withdrawn_at }));
  }

  async function withdrawIn(db: PoolClient, actor: Actor, id: string, releaseId: string, reason: string, auditActor = actor.id) {
    await releases.lockReleases(db, workspaceId);
    const entry = await collection(actor, id, 'publisher', db);
    const row = await releases.findRelease(db, workspaceId, recordId(releaseId));
    if (row?.slug !== entry.slug) throw new PublishingError(404, 'Release unavailable.');
    if (!row.withdrawn_at) {
      await releases.withdrawRelease(db, { workspaceId, actorId: auditActor }, releaseId, await releases.publicationTime(db), reason);
    }
  }

  async function withdrawWith(actor: Actor, id: string, releaseId: string, enqueue?: (db: PoolClient) => Promise<void>) {
    return inTransaction(pool, async db => {
      await withdrawIn(db, actor, id, releaseId, 'Collection withdrawn');
      await enqueue?.(db);
    });
  }

  const withdraw = (actor: Actor, id: string, releaseId: string) => withdrawWith(actor, id, releaseId);

  async function publicRelease(slug: string, id?: string) {
    const saved = await publicRecords.get(slug, id && recordId(id));
    if (saved.kind !== 'collection') throw new PublishingError(404, 'Release unavailable.');
    const { id: releaseId, title, manifest, bodyMarkdown, publishedAt } = saved as typeof saved & { id: string; manifest: Edition[] };
    const row = await releases.findRelease<PublicReleaseSnapshot>(pool, workspaceId, releaseId);
    const payload = row && (await releases.openedRelease(row)).payload;
    return { id: releaseId, title, manifest, markdown: bodyMarkdown, created_at: new Date(publishedAt), withdrawn_at: null,
      artifactAt: payload?.artifactAt, publicEvidence: payload?.publicEvidence, media: payload?.media, artifacts: payload?.artifacts };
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
    const stored = await releases.findRelease<PublicReleaseSnapshot>(db, workspaceId, recordId(releaseId));
    const row = stored && await releases.openedRelease(stored);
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
    if (await privateTestCopy(pool)) return [];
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
    collection, stageRelease, stageAgent, readReview, checkReview, publish, publishIn, releaseHistory, withdraw, withdrawIn, withdrawWith, publicRelease, exportPublicRelease,
    exportCollectionForPublisher, exportCollectionForExchange, isTestCopy: () => privateTestCopy(pool), publicLibrary, currentCollectionEditions, publicVersions, storedRelease };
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
      }, () => ctx.get('publishingEvidence')));
  },
});
