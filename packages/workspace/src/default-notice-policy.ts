import { definePlugin } from '../../sdk/src/sdk.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import type { WorkspaceNoticePolicy } from './notice-workflow.ts';
import type {} from './notice-operations.ts';

export const publishingNoticeChoices: [string, string][] = [['published', 'New collection releases'], ['withdrawn', 'Withdrawn releases']];
type PublicationNotice = { id: string; topic: string; title: string; slug: string; recorded_at: Date; read_at: Date | null };
export type PublicationNoticeView = Omit<PublicationNotice, 'recorded_at' | 'read_at'> & { recorded_at: string; read_at: string | null };
export type PublishingNoticeActor = Actor & { workspaceId: string };

const unavailable = () => new PublishingError(404, 'Notice unavailable.');
const invalid = () => new PublishingError(400, 'This page link does not match the current filters.');
const publishingNoticePolicy: WorkspaceNoticePolicy<PublishingNoticeActor, string, PublicationNotice, PublicationNoticeView> = {
  topics: publishingNoticeChoices.map(([topic]) => topic),
  storage: { preferences: 'publishing_notice_preferences', reads: 'publishing_notice_reads' },
  async select(db, actor, enabledTopics, { after, limit, id }) {
    const { rows } = await db.query<Omit<PublicationNotice, 'read_at'>>(`
      SELECT a.id, a.operation AS topic,p.payload->>'title' AS title,p.slug,a.recorded_at
      FROM publication_audit a JOIN publications p ON p.id=a.publication_id
      JOIN tree_collections c ON c.slug=p.slug
      LEFT JOIN publication_audit previous ON previous.id=$5
      WHERE p.workspace_id=$2 AND a.operation=ANY($3::text[])
        AND ($4::boolean OR EXISTS (SELECT 1 FROM tree_members m WHERE m.group_id::text=c.group_id AND m.user_id=$1))
        AND (previous.id IS NULL OR a.recorded_at < previous.recorded_at
          OR (a.recorded_at = previous.recorded_at AND a.id > previous.id))
        AND ($7::text IS NULL OR a.id=$7)
      ORDER BY a.recorded_at DESC, a.id LIMIT $6`, [actor.id, actor.workspaceId, enabledTopics, actor.administrator, after, limit, id ?? null]);
    return rows;
  },
  authorizePreferences(actor) { if (!actor.id) throw unavailable(); },
  async resolve() {
    return { visible: async () => true, project: row => ({
      ...row, recorded_at: row.recorded_at.toISOString(), read_at: row.read_at?.toISOString() ?? null,
    }) };
  },
  pageErrors: { unavailable, invalidCursor: invalid },
  unavailable,
  unreadUnavailable: unavailable,
  conflict: message => new PublishingError(409, message),
};

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  provides: ['workspaceNoticePolicy'],
  migrations: ['./../../../config/postgres/migrations/006_publishing_notices.sql'],
  apply(ctx) {
    ctx.provide('workspaceNoticePolicy', publishingNoticePolicy as unknown as typeof ctx.workspaceNoticePolicy);
  },
});
