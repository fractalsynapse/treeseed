import { releaseService, type ReleaseService } from './release-service.ts';
import { documentVersions, type DocumentVersions } from '../../knowledge/src/documents.ts';
import type { PoolClient } from 'pg';
import { verifyArchiveBlob, validBlobRef, type BlobRef, type HistoricalFiles } from '../../knowledge/src/xml/archive-files.ts';
import { advanceArchiveSequence, stageRestoredPublicationPreviews } from '../../knowledge/src/archive.ts';
import type { KnowledgeFile } from '../../knowledge/src/xml/read.ts';
import { invalidTransfer, transferData, transferRecord, transferText } from '../../knowledge/src/xml/transfer-format.ts';
import type { Json } from '../../runtime/src/digest.ts';
import { PublishingError, recordId } from '../../runtime/src/record-input.ts';
import { standaloneWorkspaceId as workspace } from '../../workspace/src/working-groups.ts';

// This inventory contains durable publishing data. OIDC users, credentials, sessions,
// pending reviews and previous full backups are deliberately outside the archive.
const resources = {
  group: { table: 'tree_groups', keys: 'id', order: 'id' },
  document: { table: 'documents', keys: 'id', order: 'id' },
  edition: { table: 'document_editions', keys: 'id', order: 'document_id, number' },
  effective: { table: 'effective_editions', keys: 'version_id', order: 'version_id' },
  collection: { table: 'tree_collections', keys: 'id', order: 'id' },
  imported_order: { table: 'tree_imported_collection_pins', keys: 'collection_id', order: 'collection_id' },
  series: { table: 'publication_series', keys: 'source_id', order: 'slug' },
  release: { table: 'publications', keys: 'id', order: 'publication_sequence' },
  audit: { table: 'publication_audit', keys: 'id', order: 'id' },
  disposition: { table: 'publishing_release_dispositions', keys: 'id', order: 'applied_at, id' },
} as const;

type Kind = keyof typeof resources;
type Row = Record<string, unknown>;
type SavedExport = { id: string; group_id: string; owner_id: string; created_at: string; sha256: string; base64: string };
type Grant = { group_id: string; email: string; role: string };
export type PublishingArchive = { rows: Record<Kind, Row[]>; grants: Grant[]; exports: SavedExport[] };
const kinds = Object.keys(resources) as Kind[];

export async function capturePublishingArchive(db: PoolClient, files: HistoricalFiles, versions: DocumentVersions = documentVersions, releases: ReleaseService = releaseService) {
  const archive = [];
  for (const kind of kinds) {
    const { table, keys, order } = resources[kind];
    const { rows } = kind === 'disposition'
      ? await db.query<{ id: string; item: Json }>(`SELECT id,
        to_jsonb(item) - ARRAY['creator_id','agent','requested_at','decision','decided_by','decided_at'] AS item
        FROM publishing_release_dispositions item WHERE applied_at IS NOT NULL ORDER BY applied_at,id`)
      : kind === 'group'
      ? await db.query<{ id: string; item: Json }>(`SELECT id, jsonb_build_object('id',id,'name',name) AS item
        FROM tree_groups WHERE workspace_id=$1 ORDER BY id`, [workspace])
      : await db.query<{ id: string; item: Json }>(`SELECT ${keys} AS id, to_jsonb(item) AS item FROM ${table} item ORDER BY ${order}`);
    for (const row of rows) {
      const data = kind === 'edition' ? await versions.openedEdition(row.item as Record<string, Json>)
        : kind === 'release' ? await releases.openedRelease(row.item as Record<string, Json>) : row.item;
      archive.push(transferRecord(kind, row.id, { id: row.id, row: data }));
    }
  }
  const { rows: grants } = await db.query<Grant>(`SELECT member.group_id, lower(account.email) AS email, member.role
    FROM tree_members member JOIN tree_users account ON account.id=member.user_id
    UNION SELECT group_id,email,role FROM tree_restored_group_grants ORDER BY 1,2`);
  for (const grant of grants) {
    const id = `${grant.group_id}/${grant.email}`;
    archive.push(transferRecord('grant', id, { id, ...grant }));
  }
  const { rows: exports } = await db.query<Omit<SavedExport, 'base64'>>(`SELECT id,group_id,owner_id,created_at::text,sha256
    FROM tree_transfer_exports WHERE profile='current_edition' ORDER BY id`);
  const blobs = new Map<string, BlobRef>();
  for (const item of exports) {
    if (!blobs.has(item.sha256)) blobs.set(item.sha256, await files.retainDownload(item.id, 'application/xml', item.sha256));
    archive.push(transferRecord('export', item.id, item));
  }
  return { archive, blobs: [...blobs.values()] };
}

export function readPublishingArchive(file: KnowledgeFile): PublishingArchive {
  if (file.profile !== 'historical_knowledge') throw invalidTransfer('Choose a TreeSeed Historical knowledge backup.');
  const rows = Object.fromEntries(kinds.map(kind => [kind, []])) as unknown as Record<Kind, Row[]>;
  const grants: Grant[] = [];
  const exports: SavedExport[] = [];
  const blobs = new Map<string, string>();
  const retained = new Set<string>();
  for (const blob of file.blobs) {
    const ref = { sha256: blob.props.sha256, mediaType: blob.props.mediaType };
    if (!validBlobRef(ref) || ref.mediaType !== 'application/xml' || Object.keys(blob.props).length !== 2 || blobs.has(ref.sha256!)) throw invalidTransfer();
    verifyArchiveBlob(blob.text, ref.sha256!, invalidTransfer);
    blobs.set(ref.sha256!, blob.text);
  }
  for (const part of file.records) {
    const payload = transferData(part);
    const kind = part.props.kind!;
    if (kind === 'grant') {
      const { group_id, email, role } = payload;
      if (typeof email !== 'string' || !email.includes('@') || email !== email.toLowerCase() || email.length > 320 ||
        !['reader', 'editor', 'publisher'].includes(String(role))) throw invalidTransfer();
      grants.push({ group_id: recordId(group_id), email, role: String(role) });
    } else if (kind === 'export') {
      const sha256 = transferText(payload.sha256);
      const base64 = blobs.get(sha256);
      if (base64 === undefined) throw invalidTransfer('A retained XML export is missing.');
      retained.add(sha256);
      exports.push({ id: recordId(payload.id), group_id: recordId(payload.group_id), owner_id: transferText(payload.owner_id),
        created_at: transferText(payload.created_at), sha256, base64 });
    } else {
      if (!Object.hasOwn(resources, kind) || !payload.row || typeof payload.row !== 'object' || Array.isArray(payload.row)) throw invalidTransfer();
      const row = payload.row as Row;
      if ((kind === 'edition' && row.content_location !== undefined) || (kind === 'release' && row.payload_location !== undefined)) throw invalidTransfer('Use a portable edition record without a storage locator.');
      if (row[resources[kind as Kind].keys] !== payload.id) throw invalidTransfer();
      rows[kind as Kind].push(row);
    }
  }
  if (retained.size !== blobs.size) throw invalidTransfer('The archive contains an unreferenced artifact.');
  return { rows, grants, exports };
}

export async function restorePublishingArchive(db: PoolClient, archive: PublishingArchive, owner: string) {
  await db.query(`LOCK TABLE ${Object.values(resources).map(({ table }) => table).join(', ')}, tree_members,
    tree_transfer_exports, tree_restored_group_grants IN SHARE ROW EXCLUSIVE MODE`);
  const { rows: [existing] } = await db.query<{ occupied: boolean }>(`SELECT EXISTS (SELECT 1 FROM tree_groups
    UNION ALL SELECT 1 FROM documents UNION ALL SELECT 1 FROM tree_collections UNION ALL SELECT 1 FROM publications) AS occupied`);
  if (existing!.occupied) throw new PublishingError(409, 'Restore requires an empty TreeSeed installation.');

  for (const kind of kinds) {
    const input = archive.rows[kind] ?? [];
    if (!input.length) continue;
    if (kind === 'release') await stageRestoredPublicationPreviews(db, workspace, input.map(row => transferText(row.preview_id)));
    if (kind === 'disposition') {
      await db.query(`INSERT INTO publishing_release_dispositions
        (id,collection_id,release_id,change,impact,digest,successor_digest,expires_at,applied_at,successor_id,receipt)
        SELECT id,collection_id,release_id,change,impact,digest,successor_digest,expires_at,applied_at,successor_id,receipt
        FROM jsonb_populate_recordset(NULL::publishing_release_dispositions, $1)`, [JSON.stringify(input)]);
      continue;
    }
    if (kind === 'group') {
      await db.query(`INSERT INTO tree_groups (id, name) SELECT id, name FROM jsonb_populate_recordset(NULL::tree_groups, $1)`, [JSON.stringify(input)]);
      continue;
    }
    const { table } = resources[kind];
    if (input.some(row => 'workspace_id' in row && row.workspace_id !== workspace)) throw invalidTransfer();
    // Table names are selected from the inventory above. Archive values are data parameters.
    const override = kind === 'release' ? 'OVERRIDING SYSTEM VALUE' : '';
    const order = kind === 'edition' ? 'ORDER BY document_id, number' : '';
    await db.query(`INSERT INTO ${table} ${override} SELECT * FROM jsonb_populate_recordset(NULL::${table}, $1) ${order}`, [JSON.stringify(input)]);
  }

  const { rows: [validation] } = await db.query<{ broken: boolean }>(`SELECT EXISTS (
    SELECT 1 FROM documents d LEFT JOIN tree_groups g ON g.id::text=d.team_id
      WHERE g.id IS NULL OR d.document_type<>'book' OR d.visibility<>'team' OR d.workspace_id<>$1
    UNION ALL SELECT 1 FROM tree_collections c LEFT JOIN tree_groups g ON g.id::text=c.group_id WHERE g.id IS NULL
    UNION ALL SELECT 1 FROM tree_imported_collection_pins p JOIN tree_collections c ON c.id=p.collection_id
      CROSS JOIN LATERAL jsonb_array_elements_text(p.editions) pin(id)
      LEFT JOIN document_editions e ON e.id=pin.id LEFT JOIN documents d ON d.id=e.document_id
      WHERE e.id IS NULL OR d.team_id<>c.group_id
    UNION ALL SELECT 1 FROM publication_series s LEFT JOIN tree_collections c ON c.id::text=s.source_id AND c.slug=s.slug
      WHERE c.id IS NULL OR s.source_kind<>'collection' OR s.workspace_id<>$1
    UNION ALL SELECT 1 FROM publications p JOIN publication_series s USING (workspace_id,slug)
      JOIN tree_collections c ON c.id::text=s.source_id
      CROSS JOIN LATERAL jsonb_array_elements(p.payload->'manifest') pin
      LEFT JOIN document_editions e ON e.id=pin->>'id' LEFT JOIN documents d ON d.id=e.document_id
      WHERE e.id IS NULL OR d.team_id<>c.group_id OR e.document_id IS DISTINCT FROM pin->>'book_id'
        OR e.number::text IS DISTINCT FROM pin->>'number' OR e.content->>'title' IS DISTINCT FROM pin->>'title'
        OR e.content->>'bodyMarkdown' IS DISTINCT FROM pin->>'markdown'
        OR (pin->>'related' IS NOT NULL AND (pin->>'related' IS DISTINCT FROM e.content->>'related'
          OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p.payload->'manifest') related WHERE related->>'id'=pin->>'related')))
    UNION ALL SELECT 1 FROM publications p WHERE jsonb_typeof(p.payload->'manifest') IS DISTINCT FROM 'array'
      OR p.payload->>'title' IS NULL OR p.payload->>'markdown' IS NULL OR jsonb_array_length(p.payload->'manifest') NOT BETWEEN 1 AND 100
    UNION ALL SELECT 1 FROM publishing_release_dispositions d JOIN tree_collections c ON c.id=d.collection_id
      JOIN publications p ON p.id=d.release_id LEFT JOIN publications s ON s.id=d.successor_id
      WHERE p.workspace_id<>$1 OR p.slug<>c.slug OR d.receipt->>'release' IS DISTINCT FROM p.id
        OR d.impact->>'id' IS DISTINCT FROM p.id OR d.impact->>'path' IS DISTINCT FROM '/read/'||c.slug||'/'||p.id
        OR d.change->>'action' IS DISTINCT FROM d.receipt->>'action'
        OR COALESCE(d.change->>'action','') NOT IN ('erratum','successor','withdraw')
        OR (d.change->>'action'='withdraw' AND p.withdrawn_at IS NULL)
        OR (d.change->>'action'='erratum' AND COALESCE(d.change->>'notice','')='')
        OR (d.change->>'action'='successor') IS DISTINCT FROM (s.id IS NOT NULL)
        OR (s.id IS NOT NULL AND (s.slug<>p.slug OR s.workspace_id<>p.workspace_id
          OR s.publication_sequence<=p.publication_sequence OR d.receipt#>>'{successor,id}' IS DISTINCT FROM s.id
          OR d.receipt#>>'{successor,path}' IS DISTINCT FROM '/read/'||c.slug||'/'||s.id))
    UNION ALL SELECT 1 FROM document_editions e JOIN documents d ON d.id=e.document_id
      LEFT JOIN document_editions linked ON linked.id=e.content->>'related' LEFT JOIN documents target ON target.id=linked.document_id
      WHERE e.content->>'related' IS NOT NULL AND (linked.id IS NULL OR d.team_id<>target.team_id)
  ) AS broken`, [workspace]);
  if (validation!.broken) throw invalidTransfer('The archive contains a broken group, edition, or release reference.');

  for (const grant of archive.grants) await db.query(`INSERT INTO tree_restored_group_grants (group_id,email,role) VALUES ($1,$2,$3)`,
    [grant.group_id, grant.email, grant.role]);
  await db.query(`WITH matching AS (
    SELECT g.group_id, u.id, g.role, g.email FROM tree_restored_group_grants g
    JOIN tree_users u ON lower(u.email)=g.email WHERE (SELECT count(*) FROM tree_users a WHERE lower(a.email)=g.email)=1
  ), applied AS (
    INSERT INTO tree_members (group_id,user_id,role) SELECT group_id,id,role FROM matching RETURNING group_id,user_id
  ) DELETE FROM tree_restored_group_grants g USING matching m, applied a WHERE m.group_id=g.group_id AND m.email=g.email
    AND a.group_id=m.group_id AND a.user_id=m.id`);
  for (const item of archive.exports) {
    await db.query(`INSERT INTO tree_transfer_exports (id,group_id,profile,owner_id,created_at,sha256,bytes)
      VALUES ($1,$2,'current_edition',$3,$4,$5,$6)`, [item.id, item.group_id, owner, item.created_at, item.sha256, Buffer.byteLength(item.base64, 'base64')]);
  }
}

export function finishPublishingRestore(db: PoolClient) {
  return advanceArchiveSequence(db, { name: 'publications', resource: 'release' }, 'publication_sequence');
}
