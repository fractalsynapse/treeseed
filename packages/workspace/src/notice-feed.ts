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
        if ((!unreadOnly || !row.read_at) && await permitted(row)) items.push(project(row));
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

export async function noticeReadTimes(db: Query, table: Parameters<typeof recordNoticeRead>[1], participant: string, events: readonly string[]) {
  if (!events.length) return new Map<string, Date>();
  const { rows } = await db.query<{ event_id: string; read_at: Date }>(`
    SELECT event_id, read_at FROM ${table} WHERE participant_id=$1 AND event_id=ANY($2::text[])`, [participant, events]);
  return new Map(rows.map(row => [row.event_id, row.read_at]));
}
