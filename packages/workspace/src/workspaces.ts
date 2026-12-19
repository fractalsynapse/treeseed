import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { prepareWorkspaceCursor } from './paging.ts';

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

export async function prepareInstalledWorkspace(db: PoolClient, options: {
  name: string;
  initial?: { id: string; name: string };
  onCreated?(workspace: WorkspaceRecord): Promise<void>;
}) {
  let workspace = await installedWorkspace(db);
  if (!workspace) {
    workspace = await createInstallationWorkspace(db, options.initial?.id ?? `ws_${randomUUID()}`, options.initial?.name ?? options.name);
    await options.onCreated?.(workspace);
  }
  if (options.initial && workspace.id !== options.initial.id) throw new Error('The deployment does not match the installation database.');
  await prepareWorkspaceCursor(db, workspace.id);
  return workspace;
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

export async function recordSettingsChange(db: Database, actor: string, workspace: WorkspaceRecord) {
  await db.query(`INSERT INTO organization_settings_events (workspace_id, revision, actor_id, name, public_reader_mode)
    VALUES ($1,$2,$3,$4,$5)`, [workspace.id, workspace.revision, actor, workspace.name, workspace.public_reader_mode]);
}

export async function recordBrandChange(db: Database, actor: string, workspace: WorkspaceRecord, asset: string, digest: string | null) {
  await db.query(`INSERT INTO organization_presentation_events (workspace_id, actor_id, section, revision, asset, digest)
    VALUES ($1,$2,'branding',$3,$4,$5)`, [workspace.id, actor, workspace.revision, asset, digest]);
}

export function normalizeOrganizationName(value: string) {
  const name = value.normalize('NFC').trim();
  return name && [...name].length <= 240 && !/[\r\n]/.test(name) ? name : null;
}

export function workspaceReaderOrigin(mode: PublicReaderMode, origin: URL, external?: URL) {
  return mode === 'external' ? external?.origin : origin.origin;
}

export async function saveWorkspaceSettings(db: Database, workspace: string,
  input: { name: string; publicReaderMode: PublicReaderMode; expectedRevision: number }, external: URL | undefined,
  errors: { invalid(message: string): Error; conflict(): Error }) {
  const name = normalizeOrganizationName(input.name);
  if (!name) throw errors.invalid('Enter one line for the organization name.');
  if (input.publicReaderMode === 'external' && !external) {
    throw errors.invalid('Configure a distinct external reader origin before selecting it.');
  }
  const saved = await updateWorkspace(db, workspace, name, input.publicReaderMode, input.expectedRevision);
  if (!saved) throw errors.conflict();
  return saved;
}
