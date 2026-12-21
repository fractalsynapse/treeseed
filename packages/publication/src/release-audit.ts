import type { PoolClient } from 'pg';

type Query = Pick<PoolClient, 'query'>;
type Position = { id: string; time: string };
type Row = { id: string; publication_id: string; version_id: string; actor_id: string; reason: string | null;
  recorded_at: Date; sort_time: string; operation: string; slug: string; title: string | null; withdrawn: boolean };

export const releaseAudit = {
  async position(db: Query, workspace: string, id: string) {
    const { rows: [row] } = await db.query<{ time: string }>(`SELECT a.recorded_at::text AS time FROM publication_audit a
      JOIN publications p ON p.id = a.publication_id WHERE p.workspace_id = $1 AND a.id = $2`, [workspace, id]);
    return row?.time;
  },
  async page(db: Query, workspace: string, limit: number, after?: Position) {
    const { rows } = await db.query<Row>(`SELECT a.id, a.publication_id, p.version_id, a.actor_id, a.reason, a.recorded_at,
      (extract(epoch FROM a.recorded_at) * 1000000)::bigint::text AS sort_time, a.operation, p.slug, p.withdrawn_at IS NOT NULL AS withdrawn,
      NULLIF(concat_ws(' · ', p.payload->'edition'->>'title',
        CASE WHEN p.payload->'edition'->>'editionNumber' IS NOT NULL THEN 'Edition ' || (p.payload->'edition'->>'editionNumber') END), '') AS title
      FROM publication_audit a JOIN publications p ON p.id = a.publication_id WHERE p.workspace_id = $1
        AND ($2::timestamptz IS NULL OR (a.recorded_at, a.id COLLATE "C") < ($2, $3 COLLATE "C"))
      ORDER BY a.recorded_at DESC, a.id COLLATE "C" DESC LIMIT $4`, [workspace, after?.time ?? null, after?.id ?? null, limit]);
    return rows;
  },
};
