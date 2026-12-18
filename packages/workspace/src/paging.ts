import type { PoolClient } from 'pg';
import { listCursor } from '../../knowledge/src/scoped-query.ts';

type Query = Pick<PoolClient, 'query'>;
type PageInput = { limit?: number; cursor?: string };
type PageActor = { workspaceId: string; id: string };
export type PageErrors = { unavailable(): Error; invalidCursor(): Error };

export async function prepareWorkspaceCursor(db: Query, workspace: string) {
  await db.query('INSERT INTO library_cursor_keys (workspace_id) VALUES ($1) ON CONFLICT (workspace_id) DO NOTHING', [workspace]);
}

export async function workspaceCursor<Position extends object>(
  db: Query, workspace: string, scope: string, errors: PageErrors,
) {
  const sign = await workspaceCursorSigner(db, workspace, errors);
  return sign<Position>(scope);
}

export async function workspaceCursorSigner(db: Query, workspace: string, errors: PageErrors) {
  const { rows: [row] } = await db.query<{ signing_key: string }>(
    'SELECT signing_key FROM library_cursor_keys WHERE workspace_id = $1', [workspace]);
  if (!row) throw errors.unavailable();
  return <Position extends object>(scope: string) => listCursor<Position>(row.signing_key, scope, errors.invalidCursor);
}

export async function scopedWorkspaceCursor<Position extends object>(
  db: Query, actor: PageActor, input: PageInput, scope: unknown[], errors: PageErrors,
) {
  const limit = input.limit ?? 30;
  const cursor = await workspaceCursor<Position>(db, actor.workspaceId, JSON.stringify([actor.workspaceId, actor.id, scope, limit]), errors);
  return { limit, cursor };
}

export async function pageWorkspaceRecords<Item extends { id: string }>(
  db: Query, actor: PageActor, input: PageInput, scope: unknown[], errors: PageErrors,
  read: (after: string, limit: number) => Promise<Item[]>,
) {
  const { limit, cursor } = await scopedWorkspaceCursor<{ id: string }>(db, actor, input, scope, errors);
  const after = input.cursor ? cursor.decode(input.cursor).id : '';
  const result = await read(after, limit + 1);
  const items = result.slice(0, limit);
  return { items, nextCursor: result.length > limit ? cursor.encode({ id: items[limit - 1].id }) : null };
}

export async function pageOrderedWorkspaceItems<Item extends { id: string }>(
  db: Query, workspace: string, input: PageInput, items: readonly Item[], scope: (limit: number) => string, errors: PageErrors,
) {
  const limit = input.limit ?? 30;
  if (!input.cursor && items.length <= limit) return { items: [...items], nextCursor: null };
  const cursor = await workspaceCursor<{ id: string }>(db, workspace, scope(limit), errors);
  const after = input.cursor ? cursor.decode(input.cursor) : undefined;
  const start = after ? items.findIndex(({ id }) => id === after.id) + 1 : 0;
  const page = items.slice(start, start + limit);
  return { items: page, nextCursor: start + limit < items.length ? cursor.encode({ id: page.at(-1)!.id }) : null };
}
