import type { PoolClient } from 'pg';

type Query = Pick<PoolClient, 'query'>;
type Table = 'notice_preferences' | 'publishing_notice_preferences';
export type NoticePreferences<Topic extends string = string> = { enabledTopics: Topic[] };

export function noticePreferences<Topic extends string>(table: Table, topics: readonly Topic[]) {
  return {
    async read(db: Query, workspace: string, participant: string): Promise<NoticePreferences<Topic>> {
      const { rows: [row] } = await db.query<{ enabled_topics: Topic[] }>(`SELECT enabled_topics FROM ${table}
        WHERE workspace_id=$1 AND participant_id=$2`, [workspace, participant]);
      return { enabledTopics: row?.enabled_topics ?? [...topics] };
    },
    select(input: NoticePreferences) {
      return topics.filter(topic => input.enabledTopics.includes(topic));
    },
    async write(db: Query, workspace: string, participant: string, enabledTopics: Topic[]) {
      await db.query(`INSERT INTO ${table} (workspace_id,participant_id,enabled_topics)
        VALUES ($1,$2,$3) ON CONFLICT (workspace_id,participant_id) DO UPDATE SET enabled_topics=EXCLUDED.enabled_topics`,
      [workspace, participant, enabledTopics]);
      return { enabledTopics };
    },
  };
}

export function workspaceNoticePreferences<Topic extends string>(topics: readonly Topic[]) {
  return noticePreferences('notice_preferences', topics);
}
