import type { PoolClient } from 'pg';

type Query = Pick<PoolClient, 'query'>;
type NoticeRow = { id: string; read_at: Date | null };
type NoticeSelection = { after: string; limit: number; unreadOnly: boolean; id?: string };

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

type QueuedNoticeSource = { table: string; topic: string; requestedAt: string };

export function queuedNoticeDelivery({ table, topic, requestedAt }: QueuedNoticeSource) {
  for (const identifier of [table, topic, requestedAt]) {
    if (!/^[a-z][a-z0-9_]*$/.test(identifier)) throw new Error('Invalid queued notice source.');
  }
  return async (db: Query, workspace: string) => {
    const { rowCount } = await db.query(`WITH pending AS (
        SELECT id FROM ${table} WHERE workspace_id=$1 AND ${topic} IS NOT NULL AND delivered_at IS NULL
        ORDER BY ${requestedAt}, id COLLATE "C" LIMIT 50 FOR UPDATE SKIP LOCKED
      ) UPDATE ${table} SET delivered_at=clock_timestamp() FROM pending WHERE ${table}.id=pending.id`, [workspace]);
    return rowCount ?? 0;
  };
}
