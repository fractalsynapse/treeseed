import type { PoolClient } from 'pg';

type Database = Pick<PoolClient, 'query'>;
export type PublicReaderMode = 'built_in' | 'external';
export type WorkspaceRecord = { id: string; name: string; public_reader_mode: PublicReaderMode; revision: number };

export async function installedWorkspace(db: Database) {
  const { rows: [row] } = await db.query<WorkspaceRecord>(`SELECT w.* FROM installation_workspace i JOIN workspaces w ON w.id=i.workspace_id`);
  return row;
}

export async function createInstallationWorkspace(db: PoolClient, id: string, name: string) {
  const { rows: [row] } = await db.query<WorkspaceRecord>('INSERT INTO workspaces (id, name) VALUES ($1, $2) RETURNING *', [id, name]);
  await db.query('INSERT INTO installation_workspace (workspace_id) VALUES ($1)', [id]);
  return row;
}

export async function readWorkspace(db: Database, id: string, lock = false) {
  const { rows: [row] } = await db.query<WorkspaceRecord>('SELECT * FROM workspaces WHERE id=$1' + (lock ? ' FOR UPDATE' : ''), [id]);
  return row;
}

export async function updateWorkspace(db: Database, id: string, name: string, mode: PublicReaderMode, expectedRevision?: number) {
  const { rows: [row] } = await db.query<WorkspaceRecord>(`UPDATE workspaces SET name=$2, public_reader_mode=$3, revision=revision+1
    WHERE id=$1 AND ($4::integer IS NULL OR revision=$4) RETURNING *`, [id, name, mode, expectedRevision ?? null]);
  return row;
}

export async function advanceWorkspaceRevision(db: Database, id: string) {
  const { rows: [row] } = await db.query<WorkspaceRecord>('UPDATE workspaces SET revision=revision+1 WHERE id=$1 RETURNING *', [id]);
  return row;
}

export async function countWorkspaces(db: Database) {
  const { rows: [row] } = await db.query<{ count: string }>('SELECT count(*)::text AS count FROM workspaces');
  return row.count;
}

export function restoreWorkspace(db: Database, id: string, name: string | null, mode: string | null, revision: string | null) {
  return db.query('UPDATE workspaces SET name=$2,public_reader_mode=$3,revision=$4 WHERE id=$1', [id, name, mode, revision]);
}
