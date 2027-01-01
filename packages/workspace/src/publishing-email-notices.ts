import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import { editorialPath, editorialTaskLabel } from '../../knowledge/src/editorial-contract.ts';
import { standaloneWorkspaceId } from './working-groups.ts';

export const notificationEvents = ['action-required', 'book-updated'] as const;
export const notificationFrequencies = ['real-time', 'daily', 'weekly'] as const;
export type NotificationRuleInput = {
  event: typeof notificationEvents[number];
  frequency: typeof notificationFrequencies[number];
  bookIds: string[] | null;
};
type Rule = NotificationRuleInput & { id: string };
type Query = Pick<PoolClient, 'query'>;
type Book = { id: string; title: string };

async function visibleBooks(db: Query, actor: Actor) {
  return (await db.query<Book>(`SELECT d.id, d.title FROM documents d WHERE d.document_type='book' AND d.workspace_id=$3
    AND ($2 OR EXISTS (SELECT 1 FROM tree_members m WHERE m.user_id=$1 AND m.group_id::text=d.team_id))
    ORDER BY d.title,d.id`, [actor.id, actor.administrator, standaloneWorkspaceId])).rows;
}

export function publishingEmailRules(pool: Pool) {
  async function list(actor: Actor) {
    const [rules, books] = await Promise.all([
      pool.query<Rule>('SELECT id,event,frequency,book_ids AS "bookIds" FROM publishing_notification_rules WHERE owner_id=$1 ORDER BY event,id', [actor.id]),
      visibleBooks(pool, actor),
    ]);
    const allowed = new Set(books.map(book => book.id));
    return { books, rules: rules.rows.map(rule => ({ ...rule, bookIds: rule.bookIds?.filter(id => allowed.has(id)) ?? null })) };
  }
  return {
    list,
    async save(actor: Actor, input: NotificationRuleInput, id?: string) {
      await inTransaction(pool, async db => {
        await db.query('SELECT id FROM tree_users WHERE id=$1 FOR UPDATE', [actor.id]);
        const books = input.bookIds && [...new Set(input.bookIds)];
        if (books) {
          const allowed = new Set((await visibleBooks(db, actor)).map(book => book.id));
          if (!books.length || books.some(book => !allowed.has(book))) throw new PublishingError(422, 'Choose books you can read.');
        }
        const overlap = await db.query(`SELECT 1 FROM publishing_notification_rules WHERE owner_id=$1 AND event=$2
          AND id IS DISTINCT FROM $3 AND (book_ids IS NULL OR $4::text[] IS NULL OR book_ids && $4) LIMIT 1`,
        [actor.id, input.event, id ?? null, books]);
        if (overlap.rowCount) throw new PublishingError(409, 'A rule for this event already covers one of these books.');
        if (id) {
          const result = await db.query('UPDATE publishing_notification_rules SET event=$3, frequency=$4, book_ids=$5 WHERE owner_id=$1 AND id=$2',
            [actor.id, id, input.event, input.frequency, books]);
          if (!result.rowCount) throw new PublishingError(404, 'Notification rule unavailable.');
        } else await db.query('INSERT INTO publishing_notification_rules (owner_id,id,event,frequency,book_ids) VALUES ($1,$2,$3,$4,$5)',
          [actor.id, randomUUID(), input.event, input.frequency, books]);
      });
      return list(actor);
    },
    async remove(actor: Actor, id: string) {
      await pool.query('DELETE FROM publishing_notification_rules WHERE owner_id=$1 AND id=$2', [actor.id, id]);
      return list(actor);
    },
  };
}

function digestTimeZone() {
  return new Intl.DateTimeFormat('en', { timeZone: process.env.TREESEED_NOTIFICATION_TIME_ZONE || process.env.TZ || 'UTC' })
    .resolvedOptions().timeZone;
}

export async function queueBookNotifications(db: Query, release: string, group: string,
  editions: readonly { id: string; book_id: string; title: string }[], at: Date) {
  if (!editions.length) return;
  await db.query(`INSERT INTO publishing_book_notification_deliveries
    (owner_id,edition_id,book_id,title,group_id,release_id,send_at,frequency)
    SELECT DISTINCT rule.owner_id, item.id, item.book_id, item.title, $2, $1,
      CASE rule.frequency
        WHEN 'daily' THEN (date_trunc('day', $3::timestamptz AT TIME ZONE $4) + interval '1 day 9 hours') AT TIME ZONE $4
        WHEN 'weekly' THEN (date_trunc('week', $3::timestamptz AT TIME ZONE $4) + interval '1 week 9 hours') AT TIME ZONE $4
        ELSE $3::timestamptz END, rule.frequency
    FROM jsonb_to_recordset($5::jsonb) AS item(id text, book_id text, title text)
    JOIN publishing_notification_rules rule ON rule.event='book-updated'
      AND (rule.book_ids IS NULL OR item.book_id=ANY(rule.book_ids))
    JOIN tree_users u ON u.id=rule.owner_id
    WHERE u.administrator OR EXISTS (SELECT 1 FROM tree_members m WHERE m.user_id=u.id AND m.group_id::text=$2)
    ON CONFLICT DO NOTHING`, [release, group, at, digestTimeZone(), JSON.stringify(editions)]);
}

export async function sendBookNotifications(pool: Pool, origin: URL, send: (address: string, subject: string, text: string) => Promise<boolean>) {
  await inTransaction(pool, async db => {
    const locked = await db.query('SELECT pg_try_advisory_xact_lock(1969253311) AS locked');
    if (!locked.rows[0].locked) return;
    const { rows: [due] } = await db.query<{ owner_id: string; frequency: string }>(`SELECT owner_id,frequency
      FROM publishing_book_notification_deliveries WHERE finished_at IS NULL AND send_at<=now() ORDER BY send_at LIMIT 1`);
    if (!due) return;
    const { rows } = await db.query<{ edition_id: string; title: string; email: string; slug: string; release_id: string; eligible: boolean }>(`
      SELECT d.edition_id,d.title,u.email,p.slug,d.release_id,
        (p.withdrawn_at IS NULL AND (u.administrator OR EXISTS
          (SELECT 1 FROM tree_members m WHERE m.group_id::text=d.group_id AND m.user_id=u.id))
          AND EXISTS (SELECT 1 FROM publishing_notification_rules r WHERE r.owner_id=u.id AND r.event='book-updated'
            AND (r.book_ids IS NULL OR d.book_id=ANY(r.book_ids)))
          AND EXISTS (SELECT 1 FROM participant_identities i JOIN bundled_verified_addresses a ON a.identity_id=i.id
            WHERE i.participant_id=u.id AND i.revoked_at IS NULL AND NOT i.restore_detached AND a.email=lower(u.email))) AS eligible
      FROM publishing_book_notification_deliveries d JOIN tree_users u ON u.id=d.owner_id
        JOIN publications p ON p.id=d.release_id
      WHERE d.owner_id=$1 AND d.frequency=$2 AND d.finished_at IS NULL AND d.send_at<=now()
      ORDER BY d.send_at,d.edition_id LIMIT 100`, [due.owner_id, due.frequency]);
    const visible = rows.filter(row => row.eligible);
    const subject = due.frequency === 'daily' ? 'Your daily TreeSeed book updates'
      : due.frequency === 'weekly' ? 'Your weekly TreeSeed book updates' : 'New TreeSeed book editions';
    const delivered = !visible.length || await send(visible[0].email, subject, visible.map(row =>
      `${row.title}\n${new URL(`/read/${encodeURIComponent(row.slug)}/${encodeURIComponent(row.release_id)}`, origin).href}`).join('\n\n'));
    await db.query(`UPDATE publishing_book_notification_deliveries
      SET finished_at=CASE WHEN $3 THEN now() ELSE finished_at END,
          send_at=CASE WHEN $3 THEN send_at ELSE now()+interval '5 minutes' END
      WHERE owner_id=$1 AND edition_id=ANY($2::text[])`, [due.owner_id, rows.map(row => row.edition_id), delivered]);
  });
}

export async function queueEditorialEmail(db: Query, task: string, recipient: string, book: string, group: string) {
  await db.query(`INSERT INTO publishing_editorial_email (task_id,recipient_id,frequency,send_at)
    SELECT $1,u.id,r.frequency,
      CASE r.frequency
        WHEN 'daily' THEN (date_trunc('day', now() AT TIME ZONE $5) + interval '1 day 9 hours') AT TIME ZONE $5
        WHEN 'weekly' THEN (date_trunc('week', now() AT TIME ZONE $5) + interval '1 week 9 hours') AT TIME ZONE $5
        ELSE now() END
    FROM tree_users u JOIN publishing_notification_rules r ON r.owner_id=u.id
    WHERE u.id=$2 AND r.event='action-required' AND (r.book_ids IS NULL OR $3=ANY(r.book_ids))
      AND (u.administrator OR EXISTS (SELECT 1 FROM tree_members m WHERE m.user_id=u.id AND m.group_id::text=$4))
    ON CONFLICT DO NOTHING`, [task, recipient, book, group, digestTimeZone()]);
}

export async function sendEditorialEmail(pool: Pool, origin: URL, send: (address: string, subject: string, text: string) => Promise<boolean>) {
  await inTransaction(pool, async db => {
    const { rows: [lock] } = await db.query<{ acquired: boolean }>('SELECT pg_try_advisory_xact_lock(1969253312) AS acquired');
    if (!lock?.acquired) return;
    const { rows: [due] } = await db.query<{ recipient_id: string; frequency: string }>(`SELECT recipient_id,frequency
      FROM publishing_editorial_email WHERE finished_at IS NULL AND send_at<=now() ORDER BY send_at LIMIT 1`);
    if (!due) return;
    const { rows } = await db.query<{ id: string; eligible: boolean; email: string; book: string; edition: string;
      number: number; title: string; kind: 'assigned' | 'changes-requested' }>(`
      SELECT d.task_id AS id,u.email,t.book,t.edition,t.number,COALESCE(t.title,b.title) AS title,t.kind,
        (t.id IS NOT NULL AND EXISTS (
          SELECT 1 FROM publishing_notification_rules r WHERE r.owner_id=u.id AND r.event='action-required'
            AND r.frequency=d.frequency AND (r.book_ids IS NULL OR t.book=ANY(r.book_ids)))
          AND EXISTS (SELECT 1 FROM participant_identities i JOIN bundled_verified_addresses a ON a.identity_id=i.id
            WHERE i.participant_id=u.id AND i.revoked_at IS NULL AND NOT i.restore_detached AND a.email=lower(u.email))) AS eligible
      FROM publishing_editorial_email d JOIN tree_users u ON u.id=d.recipient_id
        LEFT JOIN publishing_editorial_active_tasks t ON t.id=d.task_id
        LEFT JOIN documents b ON b.id=t.book
      WHERE d.recipient_id=$1 AND d.frequency=$2 AND d.finished_at IS NULL AND d.send_at<=now()
      ORDER BY d.send_at,d.task_id LIMIT 100`, [due.recipient_id, due.frequency]);
    const visible = rows.filter(row => row.eligible);
    const subject = due.frequency === 'daily' ? 'Your daily TreeSeed review tasks'
      : due.frequency === 'weekly' ? 'Your weekly TreeSeed review tasks' : 'TreeSeed review action required';
    const body = visible.map(row =>
      `${editorialTaskLabel(row.kind)}: ${row.title} · Edition ${row.number}\n${new URL(editorialPath(row.book, row.edition), origin).href}`).join('\n\n');
    const delivered = !visible.length || await send(visible[0]!.email, subject, body);
    await db.query(`UPDATE publishing_editorial_email
      SET finished_at=CASE WHEN $2 THEN now() ELSE finished_at END,
          send_at=CASE WHEN $2 THEN send_at ELSE now()+interval '5 minutes' END
      WHERE task_id=ANY($1::uuid[])`, [rows.map(row => row.id), delivered]);
  });
}
