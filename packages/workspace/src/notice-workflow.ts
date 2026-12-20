import type { Pool, PoolClient } from 'pg';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import type { Json } from '../../runtime/src/digest.ts';
import { pollTask } from '../../runtime/src/poll-task.ts';
import { noticePreferences, type NoticePreferences } from './notice-preferences.ts';
import type { queuedNoticeDelivery } from './notice-feed.ts';
import { pageWorkspaceRecords, type PageErrors } from './paging.ts';

type Actor = { id: string; workspaceId: string };
type Query = Pick<Pool, 'query'>;
type Page = { limit?: number; cursor?: string };
type Notice = { id: string; read_at: Date | null };
type Finder<Row> = (query: { after: string; limit: number; unreadOnly: boolean; id?: string }) => Promise<Row[]>;
export type NoticeDelivery = {
  workspace: string;
  source: Parameters<typeof queuedNoticeDelivery>[0];
  paused(): Promise<boolean>;
};

export type WorkspaceNoticePolicy<Principal extends Actor, Topic extends string, Row extends Notice, Result extends Json & { id: string }> = {
  topics: readonly Topic[];
  accountModel?: 'workspace' | 'standalone';
  authorizePreferences(actor: Principal): void;
  resolve(db: Query, actor: Principal, topics: readonly Topic[]): Promise<{
    query: Finder<Row>; visible(row: Row): Promise<boolean>; project(row: Row): Result;
  }>;
  pageErrors: PageErrors;
  unavailable(): Error;
  unreadUnavailable(): Error;
  conflict(message: string): Error;
};

export function workspaceNotices<Principal extends Actor, Topic extends string, Row extends Notice, Result extends Json & { id: string }>(
  data: Pick<PublishingDataAccess, 'commitIntent' | 'notices'>,
  policy: WorkspaceNoticePolicy<Principal, Topic, Row, Result>,
) {
  const standalone = policy.accountModel === 'standalone';
  const store = noticePreferences(standalone ? 'publishing_notice_preferences' : 'notice_preferences', policy.topics);

  function preferences(db: Query, actor: Principal) { return store.read(db, actor.workspaceId, actor.id); }
  async function reader(db: Query, actor: Principal) {
    const { enabledTopics } = await preferences(db, actor);
    const { query, visible, project } = await policy.resolve(db, actor, enabledTopics);
    return { enabledTopics, feed: data.notices.noticeFeed(query, visible, project), project };
  }
  return {
    preferences,
    save(pool: Pool, actor: Principal, input: NoticePreferences<Topic>, key: string) {
      const enabledTopics = store.select(input);
      return data.commitIntent(pool, {
        workspaceId: actor.workspaceId, actorId: actor.id, targetId: actor.id, operationId: 'saveNoticePreferences',
        normalizedInput: { enabledTopics }, idempotencyKey: key,
      }, {
        async authorize() { policy.authorizePreferences(actor); },
        execute: db => store.write(db, actor.workspaceId, actor.id, enabledTopics),
      }, policy.conflict);
    },
    async list(db: Query, actor: Principal, input: Page) {
      const { enabledTopics, feed } = await reader(db, actor);
      return pageWorkspaceRecords(db, actor, input, ['notices', enabledTopics], policy.pageErrors, feed.page);
    },
    async unread(db: Query, actor: Principal) {
      try { return await (await reader(db, actor)).feed.unreadCount(); }
      catch {
        console.error('Could not read the unread notice count.');
        throw policy.unreadUnavailable();
      }
    },
    markRead(pool: Pool, actor: Principal, id: string, key: string) {
      let delivered: { row: Row; project(row: Row): Result };
      return data.commitIntent(pool, {
        workspaceId: actor.workspaceId, actorId: actor.id, targetId: id, operationId: 'markNoticeRead', normalizedInput: {}, idempotencyKey: key,
      }, {
        async authorize(db) {
          const { feed, project } = await reader(db, actor);
          const row = await feed.find(id);
          if (!row) throw policy.unavailable();
          delivered = { row, project };
        },
        async execute(db: PoolClient) {
          const read_at = await data.notices.recordNoticeRead(db, standalone ? 'publishing_notice_reads' : 'notice_reads', id, actor.id);
          return delivered.project({ ...delivered.row, read_at });
        },
      }, policy.conflict);
    },
  };
}

export function watchNoticeDelivery(data: Pick<PublishingDataAccess, 'notices'>, pool: Pool, delivery: NoticeDelivery) {
  const project = data.notices.queuedNoticeDelivery(delivery.source);
  return pollTask(async () => {
    if (!await delivery.paused()) await project(pool, delivery.workspace);
  }, () => console.error('The local notice queue could not be read.'));
}

export type WorkspaceNoticeOperations<Principal> = {
  preferences(actor: Principal): unknown;
  save(actor: Principal, input: NoticePreferences, key: string): unknown;
  list(actor: Principal, page: Page): unknown;
  markRead(actor: Principal, id: string, key: string): unknown;
  unavailable(): Error;
  delivery?: NoticeDelivery;
};
