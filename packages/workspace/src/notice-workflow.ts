import type { Pool, PoolClient } from 'pg';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import type { Json } from '../../runtime/src/digest.ts';
import { pollTask } from '../../runtime/src/poll-task.ts';
import { noticePreferences, type NoticePreferences } from './notice-preferences.ts';
import type { NoticeSelection } from './notice-feed.ts';
import { pageWorkspaceRecords, type PageErrors } from './paging.ts';

type Actor = { id: string; workspaceId: string };
type Query = Pick<Pool, 'query'>;
type Page = { limit?: number; cursor?: string };
type Notice = { id: string; read_at: Date | null };
type NoticeStorage = {
  preferences: Parameters<typeof noticePreferences>[0];
  reads: Parameters<PublishingDataAccess['notices']['recordNoticeRead']>[1];
};
export type NoticeDelivery = {
  deliver(): Promise<unknown>;
  paused(): Promise<boolean>;
};

export type WorkspaceNoticePolicy<Principal extends Actor, Topic extends string, Row extends Notice, Result extends Json & { id: string }> = {
  topics: readonly Topic[];
  storage?: NoticeStorage;
  select(db: Query, actor: Principal, topics: readonly Topic[], selection: Omit<NoticeSelection, 'unreadOnly'>): Promise<Omit<Row, 'read_at'>[]>;
  authorizePreferences(actor: Principal): void;
  resolve(db: Query, actor: Principal): Promise<{
    visible(row: Row): Promise<boolean>; project(row: Row): Result;
  }>;
  pageErrors: PageErrors;
  unavailable(): Error;
  unreadUnavailable(): Error;
  conflict(message: string): Error;
};

export function noticeInbox<Topic extends string, Principal extends { id: string }, Row extends Notice, Result extends { id: string }>(
  data: Pick<PublishingDataAccess, 'notices'>,
  topics: readonly Topic[],
  storage: NoticeStorage,
  policy: {
    workspace(actor: Principal): string;
    reader(db: Query, actor: Principal, topics: Topic[]): Promise<{
      select(selection: NoticeSelection): Promise<Row[]>;
      visible(row: Row): boolean | Promise<boolean>;
      project(row: Row): Result;
    }>;
  },
) {
  const preferences = noticePreferences(storage.preferences, topics);
  const readPreferences = (db: Query, actor: Principal) => preferences.read(db, policy.workspace(actor), actor.id);
  return {
    preferences: readPreferences,
    selectTopics: preferences.select,
    savePreferences: (db: Query, actor: Principal, enabledTopics: Topic[]) =>
      preferences.write(db, policy.workspace(actor), actor.id, enabledTopics),
    async reader(db: Query, actor: Principal) {
      const { enabledTopics } = await readPreferences(db, actor);
      const { select, visible, project } = await policy.reader(db, actor, enabledTopics);
      return { enabledTopics, feed: data.notices.noticeFeed(select, visible, project), project };
    },
    async markRead(db: Query, actor: Principal, row: Row) {
      return { ...row, read_at: await data.notices.recordNoticeRead(db, storage.reads, row.id, actor.id) };
    },
  };
}

export function workspaceNotices<Principal extends Actor, Topic extends string, Row extends Notice, Result extends Json & { id: string }>(
  data: Pick<PublishingDataAccess, 'commitIntent' | 'notices'>,
  policy: WorkspaceNoticePolicy<Principal, Topic, Row, Result>,
) {
  const storage = policy.storage ?? { preferences: 'notice_preferences', reads: 'notice_reads' };
  const inbox = noticeInbox(data, policy.topics, storage, {
    workspace: (actor: Principal) => actor.workspaceId,
    async reader(db, actor, topics) {
      const { visible, project } = await policy.resolve(db, actor);
      return {
        visible, project,
        async select({ after, limit, id }: NoticeSelection) {
          const rows = await policy.select(db, actor, topics, { after, limit, id });
          const reads = await data.notices.noticeReadTimes(db, storage.reads, actor.id, rows.map(row => row.id));
          return rows.map(row => ({ ...row, read_at: reads.get(row.id) ?? null } as Row));
        },
      };
    },
  });
  function savePreferences(db: Query, actor: Principal, input: NoticePreferences<Topic>) {
    policy.authorizePreferences(actor);
    return inbox.savePreferences(db, actor, inbox.selectTopics(input));
  }
  async function visibleNotice(db: Query, actor: Principal, id: string) {
    const { feed, project } = await inbox.reader(db, actor);
    const row = await feed.find(id);
    if (!row) throw policy.unavailable();
    return { row, project };
  }
  return {
    preferences: inbox.preferences,
    savePreferences,
    async page(db: Query, actor: Principal, after: string, limit: number, unread = false) {
      return (await inbox.reader(db, actor)).feed.page(after, limit, unread);
    },
    async acknowledge(db: Query, actor: Principal, id: string) {
      const { row, project } = await visibleNotice(db, actor, id);
      return project(await inbox.markRead(db, actor, row));
    },
    save(pool: Pool, actor: Principal, input: NoticePreferences<Topic>, key: string) {
      const enabledTopics = inbox.selectTopics(input);
      return data.commitIntent(pool, {
        workspaceId: actor.workspaceId, actorId: actor.id, targetId: actor.id, operationId: 'saveNoticePreferences',
        normalizedInput: { enabledTopics }, idempotencyKey: key,
      }, {
        async authorize() { policy.authorizePreferences(actor); },
        execute: db => inbox.savePreferences(db, actor, enabledTopics),
      }, policy.conflict);
    },
    async list(db: Query, actor: Principal, input: Page) {
      const { enabledTopics, feed } = await inbox.reader(db, actor);
      return pageWorkspaceRecords(db, actor, input, ['notices', enabledTopics], policy.pageErrors, feed.page);
    },
    async unread(db: Query, actor: Principal) {
      try { return await (await inbox.reader(db, actor)).feed.unreadCount(); }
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
          delivered = await visibleNotice(db, actor, id);
        },
        async execute(db: PoolClient) {
          return delivered.project(await inbox.markRead(db, actor, delivered.row));
        },
      }, policy.conflict);
    },
  };
}

export function watchNoticeDelivery(delivery: NoticeDelivery) {
  return pollTask(async () => {
    if (!await delivery.paused()) await delivery.deliver();
  }, () => console.error('The local notice queue could not be read.'));
}
