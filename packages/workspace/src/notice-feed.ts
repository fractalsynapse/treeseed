import type { PoolClient } from 'pg';

type Query = Pick<PoolClient, 'query'>;
type NoticeRow = { id: string; read_at: Date | null };
export type NoticeSelection = { after: string; limit: number; unreadOnly: boolean; id?: string };

export function noticeFeed<Row extends NoticeRow, Item extends { id: string }>(
  select: (selection: NoticeSelection) => Promise<Row[]>,
  permitted: (row: Row) => boolean | Promise<boolean>,
  project: (row: Row) => Item,
) {
  async function page(after: string, limit: number, unreadOnly = false) {
    const items: Item[] = [];
    while (items.length < limit) {
      const rows = await select({ after, limit, unreadOnly });
      for (const row of rows) {
        if (await permitted(row)) items.push(project(row));
        if (items.length === limit) return items;
      }
      if (rows.length < limit) break;
      after = rows[rows.length - 1].id;
    }
    return items;
  }
  return {
    page,
    async find(id: string) {
      const [row] = await select({ id, after: '', limit: 1, unreadOnly: false });
      return row && (await permitted(row)) ? row : undefined;
    },
    async unreadCount() {
      const limit = 100;
      let after = '';
      let count = 0;
      for (;;) {
        const items = await page(after, limit, true);
        count += items.length;
        if (items.length < limit) return count;
        after = items[items.length - 1].id;
      }
    },
  };
}

export async function recordNoticeRead(db: Query, table: 'notice_reads' | 'publishing_notice_reads', event: string, participant: string) {
  const { rows: [read] } = await db.query<{ read_at: Date }>(`INSERT INTO ${table} (event_id, participant_id) VALUES ($1,$2)
    ON CONFLICT (event_id, participant_id) DO UPDATE SET read_at = ${table}.read_at RETURNING read_at`, [event, participant]);
  return read.read_at;
}

export type QueuedNoticeSource = { table: string; topic: string; requestedAt: string };

function noticeSource({ table, topic, requestedAt }: QueuedNoticeSource) {
  for (const identifier of [table, topic, requestedAt]) {
    if (!/^[a-z][a-z0-9_]*$/.test(identifier)) throw new Error('Invalid queued notice source.');
  }
  return { table, topic, requestedAt };
}

export function workspaceNoticeFinder<Row extends NoticeRow>(
  db: Query, source: QueuedNoticeSource, workspace: string, participant: string, topics: readonly string[],
) {
  const { table, topic, requestedAt } = noticeSource(source);
  return async ({ after, limit, unreadOnly, id }: NoticeSelection) => {
    const { rows } = await db.query<Row>(`SELECT e.*, r.read_at FROM ${table} e
      LEFT JOIN notice_reads r ON r.event_id = e.id AND r.participant_id = $2
      LEFT JOIN ${table} previous ON previous.id = $4 AND previous.workspace_id = $1
      WHERE e.workspace_id = $1 AND e.delivered_at IS NOT NULL AND e.${topic} = ANY($3::text[])
        AND (e.recipient_id IS NULL OR e.recipient_id = $2) AND (NOT $6::boolean OR r.read_at IS NULL)
        AND (previous.id IS NULL OR (e.${requestedAt}, e.id COLLATE "C") < (previous.${requestedAt}, previous.id COLLATE "C"))
        AND ($7::text IS NULL OR e.id = $7)
      ORDER BY e.${requestedAt} DESC, e.id COLLATE "C" DESC LIMIT $5`,
    [workspace, participant, topics, after, limit, unreadOnly, id ?? null]);
    return rows;
  };
}

export function queuedNoticeDelivery(source: QueuedNoticeSource) {
  const { table, topic, requestedAt } = noticeSource(source);
  return async (db: Query, workspace: string) => {
    const { rowCount } = await db.query(`WITH pending AS (
        SELECT id FROM ${table} WHERE workspace_id=$1 AND ${topic} IS NOT NULL AND delivered_at IS NULL
        ORDER BY ${requestedAt}, id COLLATE "C" LIMIT 50 FOR UPDATE SKIP LOCKED
      ) UPDATE ${table} SET delivered_at=clock_timestamp() FROM pending WHERE ${table}.id=pending.id`, [workspace]);
    return rowCount ?? 0;
  };
}
