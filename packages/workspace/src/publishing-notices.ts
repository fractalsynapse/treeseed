import { definePlugin } from '../../sdk/src/sdk.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { noticeInbox } from './notice-workflow.ts';
import { standaloneWorkspaceId as workspace } from './working-groups.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import type {} from '../../runtime/src/database.ts';

export const publishingNoticeChoices: [string, string][] = [['published', 'New collection releases'], ['withdrawn', 'Withdrawn releases']];
type PublicationNotice = { id: string; topic: string; title: string; slug: string; recorded_at: Date; read_at: Date | null };

function publishingNotices(ctx: import('cordis').Context) {
  const pool = ctx.publishingDatabase;
  const inbox = noticeInbox(ctx.publishingDataAccess, publishingNoticeChoices.map(([topic]) => topic),
    { preferences: 'publishing_notice_preferences', reads: 'publishing_notice_reads' }, {
      workspace: (_actor: Actor) => workspace,
      async reader(db, actor, enabledTopics) {
        return {
          visible: () => true,
          project: (row: PublicationNotice) => row,
          async select({ after, limit, unreadOnly, id }) {
            const { rows } = await db.query<PublicationNotice>(`
              SELECT a.id, a.operation AS topic,p.payload->>'title' AS title,p.slug,a.recorded_at,r.read_at
              FROM publication_audit a JOIN publications p ON p.id=a.publication_id
              JOIN tree_collections c ON c.slug=p.slug
              LEFT JOIN publishing_notice_reads r ON r.event_id=a.id AND r.participant_id=$1
              LEFT JOIN publication_audit previous ON previous.id=$6
              WHERE p.workspace_id=$2 AND a.operation=ANY($3::text[]) AND (NOT $4::boolean OR r.read_at IS NULL)
                AND ($5::boolean OR EXISTS (SELECT 1 FROM tree_members m WHERE m.group_id::text=c.group_id AND m.user_id=$1))
                AND (previous.id IS NULL OR a.recorded_at < previous.recorded_at
                  OR (a.recorded_at = previous.recorded_at AND a.id > previous.id))
                AND ($8::text IS NULL OR a.id=$8)
              ORDER BY a.recorded_at DESC, a.id LIMIT $7`, [actor.id, workspace, enabledTopics, unreadOnly, actor.administrator, after, limit, id ?? null]);
            return rows;
          },
        };
      },
    });
  return {
    readPreferences: (actor: Actor) => inbox.preferences(pool, actor),
    async feed(actor: Actor, unread = false) { return (await inbox.reader(pool, actor)).feed.page('', 100, unread); },
    async markRead(actor: Actor, event: string) {
      const row = await (await inbox.reader(pool, actor)).feed.find(event);
      if (!row) throw new PublishingError(404, 'Notice unavailable.');
      await inbox.markRead(pool, actor, row);
    },
    savePreferences: (actor: Actor, enabledTopics: string[]) =>
      inbox.savePreferences(pool, actor, inbox.selectTopics({ enabledTopics })),
  };
}

declare module 'cordis' { interface Context { publishingNotices: ReturnType<typeof publishingNotices>; } }
export default definePlugin({
  catalogScoped: true,
  provides: ['publishingNotices'], inject: ['publishingDatabase', 'publishingDataAccess'],
  migrations: ['./../../../config/postgres/migrations/006_publishing_notices.sql'],
  apply(ctx) { ctx.provide('publishingNotices', publishingNotices(ctx)); },
});
