import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import type { Json } from '../../runtime/src/digest.ts';
import type { PageErrors } from '../../workspace/src/paging.ts';
import type { ReleaseRow, ReviewConflict, Series } from './releases.ts';
import type { ReleaseService } from './release-service.ts';

type Database = Pick<PoolClient, 'query'>;
type ActorScope = { workspaceId: string; id: string };
export type RecordReleaseEdition = { slug: string; versionId: string | null; title: string; editionNumber: number | null; editionPath: string };
type Candidate<Source> = { source: Source; slug: string };
type SavedReview<Source, Page extends RecordReleaseEdition> = {
  id: string; source: Source; edition: Page & { publishedAt: null }; digest: string;
  blockers: string[]; canPublish: boolean; createdAt: string; expiresAt: string;
};
type Published<Source, Page> = { id: string; source: Source; edition: Page & { publishedAt: string }; state: 'published' | 'withdrawn' };
type Withdrawal<Source, Page> = Published<Source, Page> & { state: 'withdrawn'; withdrawnAt: string };

export type RecordReleaseReader<Payload, Page> = {
  project(payload: Payload): Page;
  eligible(id: string): boolean;
  current(slug: string): string | undefined;
};
export type RecordPublicationPolicy<Actor extends ActorScope, Source, Page extends RecordReleaseEdition, Payload extends { source: Source; edition: RecordReleaseEdition }, Details, Snapshot extends RecordReleaseReader<Payload, Page>> = {
  series(source: Source, slug: string): Series;
  authorize(actor: Actor, action: 'review' | 'withdraw'): void;
  historyScope?(actor: Actor): Promise<{ sourceKind: string; groupIds?: readonly string[] }>;
  authorizeWithdrawal?(db: Database, actor: Actor, payload: Payload): Promise<void>;
  render(db: Database, actor: Actor, input: Candidate<Source>, at: Date, preview: boolean): Promise<{ projection: Payload; blockers: string[]; sourceDetails: Details }>;
  reader(db: Database, workspace: string): Promise<Snapshot>;
  sourceDetails(details: Details, snapshot: Snapshot, edition: Page, projection: Payload): Details;
  onPublish(db: PoolClient, actor: Actor, record: Published<Source, Page>): Promise<void>;
  referenceTime(): Date | undefined;
  requireReason(reason: string): string;
  unavailable(): Error;
  expired(recovery: Omit<SavedReview<Source, Page>, 'edition' | 'digest' | 'createdAt' | 'canPublish' | 'blockers'> &
    Pick<Page, 'title' | 'editionNumber' | 'slug' | 'editionPath'> & { sourceDetails: Details }): Error;
  reviewConflict(reason: ReviewConflict, message: string): Error;
  withdrawalConflict(): Error;
  idempotencyConflict(message: string): Error;
  pageErrors: PageErrors;
};

export function recordPublication<Actor extends ActorScope, Source, Page extends RecordReleaseEdition, Payload extends { source: Source; edition: RecordReleaseEdition },
  Details, Snapshot extends RecordReleaseReader<Payload, Page>>(
  data: Pick<PublishingDataAccess, 'commitIntent' | 'versions'>, pool: Pool, releases: ReleaseService,
  policy: RecordPublicationPolicy<Actor, Source, Page, Payload, Details, Snapshot>,
) {
  const scope = (actor: Actor) => ({ workspaceId: actor.workspaceId, actorId: actor.id });
  const time = (at?: Date) => at ?? policy.referenceTime();
  type Saved = SavedReview<Source, Page>;
  type Record = Published<Source, Page>;
  type Preview = Saved & { sourceDetails: Details; publication: Record | null; publicSeriesState?: 'current' | 'earlier' };

  function projectRecord(snapshot: Snapshot, row: ReleaseRow<Payload>): Record {
    return { id: row.id, source: row.payload.source, edition: { ...snapshot.project(row.payload), publishedAt: row.created_at.toISOString() },
      state: row.withdrawn_at ? 'withdrawn' : 'published' };
  }

  async function review(db: Database, actor: Actor, input: Candidate<Source>, rendered: Awaited<ReturnType<typeof policy.render>>) {
    const { projection, blockers, sourceDetails } = rendered;
    const conflict = await releases.publicationAddressConflict(db, actor.workspaceId, policy.series(input.source, input.slug));
    if (conflict === 'slug_assigned') blockers.push('This public address is already assigned. Choose another address.');
    else if (conflict === 'source_assigned') blockers.push('This record already has a public address. Use its existing address for the next edition.');
    else if (conflict === 'edition_recorded') blockers.push('This exact edition already has a publication record.');
    const snapshot = await policy.reader(db, actor.workspaceId);
    const edition = { ...snapshot.project(projection), publishedAt: null };
    const { digest } = releases.projectedReview({ projection, edition, blockers } as unknown as Json, blockers, 'sha256:');
    return { projection, edition, digest, blockers, sourceDetails: policy.sourceDetails(sourceDetails, snapshot, edition, projection) };
  }

  async function savedPreview(db: Database, actor: Actor, id: string) {
    policy.authorize(actor, 'review');
    const row = await releases.findReview<Saved>(db, scope(actor), id);
    if (!row) throw policy.unavailable();
    return row;
  }

  async function resolvePreview(db: Database, actor: Actor, id: string, at?: Date) {
    policy.authorize(actor, 'review');
    const row = await releases.readReviewState<Saved>(db, scope(actor), id, time(at));
    if (!row) throw policy.unavailable();
    const { sourceDetails, projection } = await policy.render(db, actor, { slug: row.preview.edition.slug, source: row.preview.source }, row.now, true);
    return { ...row, sourceDetails, projection };
  }

  async function projectPreview(db: Database, workspace: string, { preview, sourceDetails, projection }: Awaited<ReturnType<typeof resolvePreview>>): Promise<Preview> {
    const { row } = await releases.reviewRelease<Payload>(db, workspace, preview.id);
    const snapshot = await policy.reader(db, workspace);
    const publication = row && !row.withdrawn_at && snapshot.eligible(row.id) ? projectRecord(snapshot, row) : null;
    const publicSeriesState = publication ? (snapshot.current(publication.edition.slug) === publication.id ? 'current' as const : 'earlier' as const) : undefined;
    return { ...preview, sourceDetails: policy.sourceDetails(sourceDetails, snapshot, preview.edition, projection), publication,
      ...(publicSeriesState && { publicSeriesState }), canPublish: !row && preview.canPublish,
      blockers: row?.withdrawn_at ? [...preview.blockers, 'This exact edition was withdrawn.'] : preview.blockers };
  }

  return {
    async preview(db: Database, actor: Actor, id: string, at?: Date) {
      const resolved = await resolvePreview(db, actor, id, at);
      if (resolved.expired) {
        const { source, expiresAt, edition: { title, editionNumber, slug, editionPath } } = resolved.preview;
        throw policy.expired({ id, source, expiresAt, title, editionNumber, slug, editionPath, sourceDetails: resolved.sourceDetails });
      }
      return projectPreview(db, actor.workspaceId, resolved);
    },
    stage(actor: Actor, input: Candidate<Source>, key: string, at?: Date) {
      return data.commitIntent(pool, { ...scope(actor), targetId: policy.series(input.source, input.slug).id,
        operationId: 'createPublicationPreview', idempotencyKey: key, normalizedInput: input as unknown as Json }, {
        async authorize() { policy.authorize(actor, 'review'); },
        async replay(db, result) {
          const resolved = await resolvePreview(db, actor, (result as Preview).id, at);
          if (resolved.expired) throw policy.reviewConflict('preview_expired', 'This preview expired. Create a fresh preview to review the edition.');
          return projectPreview(db, actor.workspaceId, resolved) as unknown as Json;
        },
        execute(db) {
          return releases.stageReleaseReview(db, scope(actor), `preview_${randomUUID()}`, time(at), async ({ id, now, expiresAt }) => {
            const { edition, digest, blockers, sourceDetails } = await review(db, actor, input, await policy.render(db, actor, input, now, true));
            const preview: Saved = { id, source: input.source, edition, digest,
              createdAt: now.toISOString(), expiresAt: expiresAt.toISOString(), canPublish: blockers.length === 0, blockers };
            return { review: preview, result: { ...preview, sourceDetails, publication: null } as unknown as Json };
          });
        },
      }, policy.idempotencyConflict) as Promise<Preview>;
    },
    publish(actor: Actor, previewId: string, input: { digest: string }, key: string, at?: Date) {
      return data.commitIntent(pool, { ...scope(actor), targetId: previewId, operationId: 'publishEdition', idempotencyKey: key, normalizedInput: input }, {
        async authorize(db, replay) {
          const { preview } = await savedPreview(db, actor, previewId);
          if (replay) await policy.render(db, actor, { slug: preview.edition.slug, source: preview.source }, await releases.publicationTime(db, time(at)), false);
        },
        async execute(db) {
          await releases.lockReleases(db, actor.workspaceId);
          const { preview, expires_at } = await savedPreview(db, actor, previewId);
          const { slug } = preview.edition;
          const source = preview.source;
          const series = policy.series(source, slug);
          if (series.kind === 'document') await data.versions.lockWorkspaceDocument(db, actor.workspaceId, series.id);
          const now = await releases.publicationTime(db, time(at));
          const rendered = await policy.render(db, actor, { source, slug }, now, false);
          return releases.confirmRelease({
            saved: preview, expiresAt: expires_at, now, digest: input.digest,
            async existing() {
              const release = await releases.reviewRelease<Payload>(db, actor.workspaceId, previewId);
              return release.state === 'published' ? projectRecord(await policy.reader(db, actor.workspaceId), release.row) as unknown as Json : undefined;
            },
            project: () => review(db, actor, { source, slug }, rendered),
            reject(reason, message) { throw policy.reviewConflict(reason, message); },
            async commit(projection) {
              const saved = await releases.saveRelease(db, scope(actor), { id: `publication_${randomUUID()}`, series, reviewId: previewId, projection, now });
              const record = projectRecord(await policy.reader(db, actor.workspaceId), saved);
              await policy.onPublish(db, actor, record);
              return record as unknown as Json;
            },
          });
        },
      }, policy.idempotencyConflict) as Promise<Record>;
    },
    async history(actor: Actor, input: { cursor?: string; limit?: number }) {
      policy.authorize(actor, 'review');
      return releases.pageReleaseHistory<Payload, Record & { publicSeriesState: 'current' | 'earlier' | 'withdrawn'; withdrawnAt: string | null }>(
        pool, scope(actor), input, policy.pageErrors, async (db, rows) => {
          const snapshot = await policy.reader(db, actor.workspaceId);
          return rows.map(row => ({ ...projectRecord(snapshot, row),
            publicSeriesState: row.withdrawn_at ? 'withdrawn' : snapshot.current(row.payload.edition.slug) === row.id ? 'current' : 'earlier',
            withdrawnAt: row.withdrawn_at?.toISOString() ?? null }));
        }, await policy.historyScope?.(actor));
    },
    withdraw(actor: Actor, id: string, input: { versionId: string | null; reason: string }, key: string, at?: Date) {
      const reason = policy.requireReason(input.reason);
      return data.commitIntent(pool, { ...scope(actor), targetId: id, operationId: 'withdrawEdition', idempotencyKey: key,
        normalizedInput: { ...input, reason } }, {
        async authorize() { policy.authorize(actor, 'withdraw'); },
        async replay(db, result) {
          const receipt = result as Withdrawal<Source, Page>;
          if (policy.authorizeWithdrawal) {
            const saved = await releases.findRelease<Payload>(db, actor.workspaceId, id);
            if (!saved) throw policy.unavailable();
            await policy.authorizeWithdrawal(db, actor, saved.payload);
          }
          if (receipt.withdrawnAt) return result;
          const row = await releases.findRelease(db, actor.workspaceId, id);
          if (!row?.withdrawn_at) throw policy.unavailable();
          return { ...receipt, withdrawnAt: row.withdrawn_at.toISOString() } as unknown as Json;
        },
        async execute(db) {
          await releases.lockReleases(db, actor.workspaceId);
          const row = await releases.findRelease<Payload>(db, actor.workspaceId, id);
          if (!row) throw policy.unavailable();
          await policy.authorizeWithdrawal?.(db, actor, row.payload);
          if (row.payload.edition.versionId !== input.versionId || row.withdrawn_at) throw policy.withdrawalConflict();
          const now = await releases.publicationTime(db, time(at));
          const updated = await releases.withdrawRelease<Payload>(db, scope(actor), id, now, reason);
          if (!updated) throw policy.withdrawalConflict();
          return { ...projectRecord(await policy.reader(db, actor.workspaceId), updated), state: 'withdrawn', withdrawnAt: now.toISOString() } as unknown as Json;
        },
      }, policy.idempotencyConflict) as Promise<Withdrawal<Source, Page>>;
    },
  };
}
