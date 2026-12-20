import type { PoolClient } from 'pg';
import type { Json } from '../../../runtime/src/digest.ts';

type Query = Pick<PoolClient, 'query'>;
type RestoreMode = 'recovery' | 'test_copy';

export const xmlImports = {
  async find<Review, Payload, Receipt>(db: Query, workspace: string, id: string, owner: string) {
    const { rows: [row] } = await db.query<{
      id: string; file_sha256: string; review: Review; payload: Payload | null; expires_at: Date; receipt: Receipt | null;
    }>('SELECT * FROM knowledge_xml_imports WHERE id=$1 AND workspace_id=$2 AND owner_digest=$3', [id, workspace, owner]);
    return row;
  },
  async stage(db: Query, input: { id: string; workspace: string; owner: string; sha256: string; review: Json; payload: Json; expiresAt: string }) {
    await db.query(`INSERT INTO knowledge_xml_imports(id,workspace_id,owner_digest,file_sha256,review,payload,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7)`, [input.id, input.workspace, input.owner, input.sha256, input.review, input.payload, input.expiresAt]);
  },
  async receipt<Receipt>(db: Query, workspace: string, id: string, owner: string | null, participant: string | null) {
    const { rows: [row] } = await db.query<{ receipt: Receipt | null }>(`SELECT receipt FROM knowledge_xml_imports
      WHERE id=$1 AND workspace_id=$2 AND (owner_digest=$3 OR bound_administrator_id=$4)`, [id, workspace, owner, participant]);
    return row?.receipt;
  },
  async finish(db: Query, workspace: string, id: string, receipt: Json, administrator?: string) {
    await db.query('UPDATE knowledge_xml_imports SET receipt=$3,payload=NULL,bound_administrator_id=$4 WHERE workspace_id=$1 AND id=$2',
      [workspace, id, receipt, administrator ?? null]);
  },
};

export const xmlRestorations = {
  async paused(db: Query, workspace?: string) {
    const { rowCount } = await db.query(`SELECT 1 FROM knowledge_xml_restoration
      WHERE integration_delivery_paused AND ($1::text IS NULL OR workspace_id=$1)`, [workspace ?? null]);
    return Boolean(rowCount);
  },
  async record(db: Query, input: { workspace: string; source: string; importId: string; administrator: string; mode: RestoreMode; identity: string }) {
    await db.query(`INSERT INTO knowledge_xml_restoration(workspace_id,source_workspace_id,import_id,administrator_id,mode,identity_id)
      VALUES($1,$2,$3,$4,$5,$6)`, [input.workspace, input.source, input.importId, input.administrator, input.mode, input.identity]);
  },
  async binding(db: Query, workspace: string, importId: string, mode: RestoreMode, administrator: string) {
    const { rows: [row] } = await db.query<{ identity: string; administratorId: string }>(`SELECT identity_id AS identity,
      administrator_id AS "administratorId" FROM knowledge_xml_restoration
      WHERE workspace_id=$1 AND import_id=$2 AND mode=$3 AND administrator_id=$4`, [workspace, importId, mode, administrator]);
    return row;
  },
  async publicTemplateSnapshots(db: Query) {
    const { rows } = await db.query<{ snapshot_id: string }>('SELECT snapshot_id FROM knowledge_xml_template_releases');
    return rows.map(({ snapshot_id }) => snapshot_id);
  },
};
