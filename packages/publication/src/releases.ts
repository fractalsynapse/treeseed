import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { pageWorkspaceRecords, type PageErrors } from '../../workspace/src/paging.ts';
import { reviewDigest } from '../../knowledge/src/editions.ts';
import type { Json } from '../../runtime/src/digest.ts';

type Database = Pick<PoolClient, 'query'>;
export type PublicationScope = { workspaceId: string; actorId: string };
export type Series = { kind: string; id: string; slug: string; versionId: string | null };
export type ReleaseRow<Payload> = { id: string; slug: string; payload: Payload; created_at: Date; withdrawn_at: Date | null };

export function projectedReview<Payload extends Json>(projection: Payload, blockers: string[], prefix: '' | 'sha256:' = '') {
  return { projection, blockers, digest: reviewDigest(projection, prefix) };
}

export function releaseExpiry(now: Date) {
  return new Date(now.getTime() + 30 * 60 * 1000);
}

export async function publicationTime(db: Database, reference?: Date | null) {
  if (reference) return reference;
  const { rows: [row] } = await db.query<{ time: Date }>('SELECT clock_timestamp() AS time');
  return row.time;
}

export function lockReleases(db: Database, workspaceId: string) {
  return db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify(['publication', workspaceId])]);
}

export async function saveReview<Review>(
  db: Database, scope: PublicationScope, id: string, review: Review, expiresAt: Date | string,
) {
  await db.query(`INSERT INTO publication_previews (id, workspace_id, creator_id, preview, expires_at)
    VALUES ($1,$2,$3,$4,$5)`, [id, scope.workspaceId, scope.actorId, JSON.stringify(review), expiresAt]);
}

export async function stageReleaseReview<Review, Result>(
  db: Database, scope: PublicationScope, id: string, reference: Date | null | undefined,
  project: (time: { id: string; now: Date; expiresAt: Date }) => Promise<{ review: Review; result: Result }>,
) {
  await lockReleases(db, scope.workspaceId);
  const now = await publicationTime(db, reference);
  const expiresAt = releaseExpiry(now);
  const { review, result } = await project({ id, now, expiresAt });
  await saveReview(db, scope, id, review, expiresAt);
  return result;
}

export async function findReview<Review>(db: Database, scope: PublicationScope, id: string) {
  const { rows: [row] } = await db.query<{ preview: Review; expires_at: Date }>(`SELECT preview, expires_at FROM publication_previews
    WHERE workspace_id = $1 AND creator_id = $2 AND id = $3`, [scope.workspaceId, scope.actorId, id]);
  return row;
}

export async function findReleaseFromReview<Payload>(db: Database, workspace: string, reviewId: string) {
  const { rows: [row] } = await db.query<ReleaseRow<Payload>>(
    'SELECT * FROM publications WHERE workspace_id = $1 AND preview_id = $2', [workspace, reviewId],
  );
  return row;
}

export async function readReviewState<Review>(db: Database, scope: PublicationScope, id: string, reference?: Date | null) {
  const row = await findReview<Review>(db, scope, id);
  if (!row) return;
  const now = await publicationTime(db, reference);
  return { ...row, now, expired: row.expires_at <= now };
}

export async function reviewRelease<Payload>(db: Database, workspace: string, review: string) {
  const row = await findReleaseFromReview<Payload>(db, workspace, review);
  if (!row) return { state: 'unpublished' as const };
  return row.withdrawn_at ? { state: 'withdrawn' as const, row } : { state: 'published' as const, row };
}

export async function findRelease<Payload>(db: Database, workspace: string, id: string) {
  const { rows: [row] } = await db.query<ReleaseRow<Payload>>(
    'SELECT * FROM publications WHERE workspace_id = $1 AND id = $2', [workspace, id],
  );
  return row;
}

export async function publicationAddressConflict(db: Database, workspace: string, series: Series) {
  const { rows } = await db.query<{ slug: string; source_kind: string; source_id: string; edition_recorded: boolean }>(`
    SELECT s.slug, s.source_kind, s.source_id, EXISTS (
      SELECT 1 FROM publications p WHERE p.workspace_id = s.workspace_id AND p.slug = s.slug
        AND p.version_id IS NOT DISTINCT FROM $5
    ) AS edition_recorded
    FROM publication_series s
    WHERE s.workspace_id = $1 AND (s.slug = $2 OR (s.source_kind, s.source_id) = ($3, $4))
    UNION ALL SELECT slug, 'imported', id, false FROM imported_public_editions WHERE workspace_id = $1 AND slug = $2
  `, [workspace, series.slug, series.kind, series.id, series.versionId]);
  if (rows.some(row => row.slug === series.slug && (row.source_kind !== series.kind || row.source_id !== series.id))) return 'slug_assigned';
  if (rows.some(row => row.slug !== series.slug)) return 'source_assigned';
  if (rows.some(row => row.edition_recorded)) return 'edition_recorded';
}

async function auditRelease(db: Database, scope: PublicationScope, id: string, operation: 'published' | 'withdrawn', now: Date, reason?: string) {
  await db.query('INSERT INTO publication_audit (id, publication_id, operation, actor_id, recorded_at, reason) VALUES ($1,$2,$3,$4,$5,$6)',
    [`audit_${randomUUID()}`, id, operation, scope.actorId, now, reason ?? null]);
}

export async function saveRelease<Payload>(db: Database, scope: PublicationScope, input: {
  id: string; series: Series; reviewId: string; projection: Payload; now: Date;
}) {
  const { id, series, reviewId, projection, now } = input;
  await db.query(`INSERT INTO publication_series (workspace_id, slug, source_kind, source_id) VALUES ($1,$2,$3,$4)
    ON CONFLICT (workspace_id, slug) DO NOTHING`, [scope.workspaceId, series.slug, series.kind, series.id]);
  const { rows: [saved] } = await db.query<ReleaseRow<Payload>>(`INSERT INTO publications
    (id, workspace_id, slug, version_id, preview_id, payload, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
  [id, scope.workspaceId, series.slug, series.versionId, reviewId, JSON.stringify(projection), now]);
  await auditRelease(db, scope, id, 'published', now);
  return saved;
}

export async function withdrawRelease<Payload>(db: Database, scope: PublicationScope, id: string, now: Date, reason: string) {
  const { rows: [row] } = await db.query<ReleaseRow<Payload>>(`UPDATE publications SET withdrawn_at = $3
    WHERE workspace_id = $1 AND id = $2 AND withdrawn_at IS NULL RETURNING *`, [scope.workspaceId, id, now]);
  if (row) await auditRelease(db, scope, id, 'withdrawn', now, reason);
  return row;
}

export async function listReleases<Payload>(db: Database, workspace: string, options: { after?: string; limit?: number; slug?: string; sourceKind?: string; groupIds?: readonly string[] } = {}) {
  const { rows } = await db.query<ReleaseRow<Payload>>(`SELECT p.* FROM publications p
    LEFT JOIN publications previous ON previous.id = $2 AND previous.workspace_id = $1
    JOIN publication_series s ON s.workspace_id = p.workspace_id AND s.slug = p.slug
    WHERE p.workspace_id = $1 AND (previous.id IS NULL OR p.publication_sequence < previous.publication_sequence)
      AND ($4::text IS NULL OR p.slug = $4) AND ($5::text IS NULL OR s.source_kind = $5)
      AND ($6::text[] IS NULL OR p.payload->>'groupId' = ANY($6))
    ORDER BY p.publication_sequence DESC LIMIT $3`, [workspace, options.after ?? null, options.limit ?? null, options.slug ?? null,
      options.sourceKind ?? null, options.groupIds ?? null]);
  return rows;
}

export function pageReleaseHistory<Payload, Item extends { id: string }>(
  pool: Pool, actor: PublicationScope, page: { cursor?: string; limit?: number }, errors: PageErrors,
  project: (db: PoolClient, rows: ReleaseRow<Payload>[]) => Promise<Item[]>,
  scope?: { sourceKind?: string; groupIds?: readonly string[] },
) {
  return inTransaction(pool, async db => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    return pageWorkspaceRecords(db, { workspaceId: actor.workspaceId, id: actor.actorId }, page, ['publications', ...(scope ? [scope] : [])], errors,
      async (after, limit) => project(db, await listReleases<Payload>(db, actor.workspaceId, { after, limit, ...scope })));
  });
}

export async function findPublicRelease<Payload>(db: Database, workspace: string, slug: string, id?: string) {
  const { rows: [row] } = await db.query<ReleaseRow<Payload>>(`SELECT * FROM (
      SELECT * FROM publications WHERE workspace_id = $1 AND slug = $2 AND ($3::text IS NULL OR id = $3)
      ORDER BY publication_sequence DESC LIMIT 1
    ) current_release WHERE withdrawn_at IS NULL`, [workspace, slug, id ?? null]);
  return row;
}

export type ReviewConflict = 'projection_changed' | 'preview_expired' | 'review_required';

// Re-read the projection in the caller's locked write transaction before confirming its exact editions.
export async function confirmRelease<Projection, Result>(options: {
  saved: { digest: string; canPublish: boolean };
  expiresAt: Date;
  now: Date;
  digest: string;
  existing(): Promise<Result | undefined>;
  project(): Promise<{ projection: Projection; digest: string; blockers: readonly string[] }>;
  commit(projection: Projection): Promise<Result>;
  reject(reason: ReviewConflict, message: string): never;
  replayExpired?: boolean;
}) {
  const existing = options.replayExpired ? await options.existing() : undefined;
  if (existing !== undefined) return existing;
  if (options.expiresAt <= options.now) options.reject('preview_expired', 'This preview expired. Create a fresh preview to review the edition.');
  if (options.digest !== options.saved.digest || !options.saved.canPublish) {
    options.reject('review_required', 'Review a fresh preview before publishing this edition.');
  }
  if (!options.replayExpired) {
    const existing = await options.existing();
    if (existing !== undefined) return existing;
  }
  const { projection, digest, blockers } = await options.project();
  if (digest !== options.saved.digest) options.reject('projection_changed', 'The public projection changed. Review a fresh preview before publishing.');
  if (blockers.length) options.reject('review_required', 'Resolve the blockers and review a fresh preview before publishing.');
  return options.commit(projection);
}

export async function readReleaseTimeline<Payload>(db: Database, workspace: string, bodySlug?: string, largeFields: readonly string[] = []) {
  const { rows } = await db.query<ReleaseRow<Payload>>(
    `SELECT id, slug, CASE WHEN slug = $2 AND withdrawn_at IS NULL THEN payload ELSE (payload - $3::text[]) #- '{edition,bodyMarkdown}' END AS payload,
      created_at, withdrawn_at,
      CASE WHEN slug=$2 AND withdrawn_at IS NULL THEN payload_location END AS payload_location FROM (
        SELECT id, slug, payload, created_at, withdrawn_at, publication_sequence AS sequence, to_jsonb(p)->'payload_location' AS payload_location
          FROM publications p WHERE workspace_id = $1
        UNION ALL
        SELECT id, slug, payload, published_at, NULL::timestamptz, NULL::bigint, NULL::jsonb
          FROM imported_public_editions WHERE workspace_id = $1
      ) records ORDER BY sequence DESC NULLS LAST, id`, [workspace, bodySlug ?? null, largeFields]);
  return rows;
}

export async function readPublishedMarkdown(db: Database, workspace: string, id: string) {
  const { rows: [row] } = await db.query<{ body: string | null }>(
    `SELECT payload #>> '{edition,bodyMarkdown}' AS body FROM publications WHERE workspace_id = $1 AND id = $2 AND withdrawn_at IS NULL
     UNION ALL SELECT payload #>> '{edition,bodyMarkdown}' FROM imported_public_editions WHERE workspace_id = $1 AND id = $2`,
    [workspace, id]);
  if (typeof row?.body !== 'string') throw new Error('Published edition text is missing.');
  return row.body;
}

export async function importPublicRelease(db: Pick<PoolClient, 'query'>, input: {
  workspace: string; id: string; slug: string; payload: unknown; publishedAt: string;
}) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify(['publication', input.workspace])]);
  const parameters = [input.workspace, input.id, input.slug, JSON.stringify(input.payload), input.publishedAt];
  const collision = await db.query(`SELECT 1 FROM publication_series WHERE workspace_id = $1 AND slug = $3
    UNION ALL SELECT 1 FROM publications WHERE workspace_id = $1 AND (id = $2 OR version_id = $2)`, parameters.slice(0, 3));
  if (collision.rowCount) throw new Error(`A publication already owns the identity ${input.slug}.`);
  await db.query(`INSERT INTO imported_public_editions (workspace_id, id, slug, payload, published_at)
    VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, parameters);
  const stored = await db.query(`SELECT 1 FROM imported_public_editions WHERE workspace_id = $1
    AND id = $2 AND slug = $3 AND payload = $4::jsonb AND published_at = $5`, parameters);
  if (!stored.rowCount) throw new Error(`The imported release ${input.slug} differs from its saved edition.`);
}
