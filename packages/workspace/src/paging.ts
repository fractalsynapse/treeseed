import type { PoolClient } from 'pg';
import { listCursor } from '../../knowledge/src/scoped-query.ts';

type Query = Pick<PoolClient, 'query'>;
type PageInput = { limit?: number; cursor?: string };
type PageActor = { workspaceId: string; id: string };
type PageErrors = { unavailable(): Error; invalidCursor(): Error };

export async function scopedWorkspaceCursor<Position extends object>(
  db: Query, actor: PageActor, input: PageInput, scope: unknown[], errors: PageErrors,
) {
  const limit = input.limit ?? 30;
  const { rows: [row] } = await db.query<{ signing_key: string }>(
    'SELECT signing_key FROM library_cursor_keys WHERE workspace_id = $1', [actor.workspaceId]);
  if (!row) throw errors.unavailable();
  const cursor = listCursor<Position>(row.signing_key, JSON.stringify([actor.workspaceId, actor.id, scope, limit]), errors.invalidCursor);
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
