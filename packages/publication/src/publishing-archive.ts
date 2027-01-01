import { releaseService, type ReleaseService } from './release-service.ts';
import { documentVersions, type DocumentVersions } from '../../knowledge/src/documents.ts';
import type { PoolClient } from 'pg';
import { verifyArchiveBlob, validBlobRef, type BlobRef, type HistoricalFiles } from '../../knowledge/src/xml/archive-files.ts';
import { advanceArchiveSequence, stageRestoredPublicationPreviews } from '../../knowledge/src/archive.ts';
import type { KnowledgeFile } from '../../knowledge/src/xml/read.ts';
import { invalidTransfer, transferData, transferRecord, transferText } from '../../knowledge/src/xml/transfer-format.ts';
import { captureOwnedPublishing, claimRestoredPublishing, stageOwnedPublishing, type PortableOwnership } from './publishing-archive-ownership.ts';
import { checkedFile, hashBytes, validateEvidenceLocations, type EvidenceRevision } from './publishing-evidence-archive.ts';
import { collectionPublicProjection } from './collection-public-projection.ts';
import type { PublicReleaseSnapshot } from './collection-release-contract.ts';
import type { Edition } from '../../knowledge/src/edition.ts';
import { digestJson, type Json } from '../../runtime/src/digest.ts';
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
  evidence_record: { table: 'publishing_evidence_records', keys: 'id', order: 'id' },
  evidence_revision: { table: 'publishing_evidence_revisions', keys: 'id', order: 'id' },
  evidence_use: { table: 'publishing_evidence_uses', keys: 'archive_key', order: 'archive_key' },
  proposal: { table: 'publishing_collection_proposals', keys: 'collection_id', order: 'collection_id' },
  homepage: { table: 'publishing_homepage_collections', keys: 'archive_key', order: 'archive_key' },
  disposition: { table: 'publishing_release_dispositions', keys: 'id', order: 'applied_at, id' },
} as const;

type Kind = keyof typeof resources;
type Row = Record<string, unknown>;
type SavedExport = { id: string; group_id: string; owner_id: string; created_at: string; sha256: string; base64: string };
type PinnedFile = { revision: string; sha256: string; mediaType: string; base64: string };
type Grant = { group_id: string; email: string; role: string };
export type PublishingArchive = { rows: Record<Kind, Row[]>; grants: Grant[]; exports: SavedExport[]; files: PinnedFile[]; owned: PortableOwnership[] };
const kinds = Object.keys(resources) as Kind[];

export async function capturePublishingArchive(db: PoolClient, files: HistoricalFiles, versions: DocumentVersions = documentVersions, releases: ReleaseService = releaseService) {
  const archive = [];
  const blobs = new Map<string, BlobRef>();
  for (const kind of kinds) {
    const { table, keys, order } = resources[kind];
    if (kind === 'evidence_revision') {
      const { rows } = await db.query<EvidenceRevision>('SELECT id,record_id,data,bytes FROM publishing_evidence_revisions ORDER BY id');
      for (const { id, record_id, data, bytes } of rows) {
        if (bytes) {
          checkedFile(data, bytes);
          const sha = hashBytes(bytes);
          if (!blobs.has(sha)) blobs.set(sha, { sha256: await files.storeContent([bytes]), mediaType: data.mime! });
          archive.push(transferRecord('pinned_file', id, { id, sha256: sha, mediaType: data.mime! }));
        }
        archive.push(transferRecord(kind, id, { id, row: { id, record_id, data } as Json }));
      }
      continue;
    }
    const { rows } = kind === 'evidence_use'
      ? await db.query<{ id: string; item: Json }>(`SELECT concat_ws('/',edition_id,source_id,section_id) AS id,
         to_jsonb(u)||jsonb_build_object('archive_key', concat_ws('/',edition_id,source_id,section_id)) AS item
         FROM publishing_evidence_uses u ORDER BY id`)
      : kind === 'homepage'
      ? await db.query<{ id: string; item: Json }>(`SELECT 'home' AS id,to_jsonb(h)||jsonb_build_object('archive_key','home') AS item
         FROM publishing_homepage_collections h WHERE slugs IS NOT NULL`)
      : kind === 'disposition'
      ? await db.query<{ id: string; item: Json }>(`SELECT id,
        to_jsonb(item) - ARRAY['creator_id','agent','requested_at','decision','decided_by','decided_at'] AS item
        FROM publishing_release_dispositions item WHERE applied_at IS NOT NULL ORDER BY applied_at,id`)
      : kind === 'group'
      ? await db.query<{ id: string; item: Json }>(`SELECT id, to_jsonb(g) AS item
        FROM tree_groups g WHERE workspace_id=$1 ORDER BY id`, [workspace])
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
  for (const item of exports) {
    if (!blobs.has(item.sha256)) blobs.set(item.sha256, await files.retainDownload(item.id, 'application/xml', item.sha256));
    archive.push(transferRecord('export', item.id, item));
  }
  for (const item of await captureOwnedPublishing(db)) archive.push(transferRecord('owned_' + item.kind, item.id, { id: item.id, payload: item.payload }));
  return { archive, blobs: [...blobs.values()] };
}

export function readPublishingArchive(file: KnowledgeFile): PublishingArchive {
  if (file.profile !== 'historical_knowledge') throw invalidTransfer('Choose a TreeSeed Historical knowledge backup.');
  const rows = Object.fromEntries(kinds.map(kind => [kind, []])) as unknown as Record<Kind, Row[]>;
  const grants: Grant[] = [];
  const exports: SavedExport[] = [];
  const files: PinnedFile[] = [];
  const owned: PortableOwnership[] = [];
  const blobs = new Map<string, string>();
  const fileIds = new Set<string>();
  const retained = new Set<string>();
  for (const blob of file.blobs) {
    const ref = { sha256: blob.props.sha256, mediaType: blob.props.mediaType };
    if (!validBlobRef(ref) || Object.keys(blob.props).length !== 2 || blobs.has(ref.sha256!)) throw invalidTransfer();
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
    } else if (kind === 'pinned_file') {
      const sha256 = transferText(payload.sha256);
      const blob = blobs.get(sha256);
      const id = recordId(payload.id);
      const mediaType = transferText(payload.mediaType);
      if (!blob || fileIds.has(id)) throw invalidTransfer('A pinned file is missing or duplicated.');
      retained.add(sha256);
      fileIds.add(id);
      files.push({ revision: id, sha256, mediaType, base64: blob });
    } else if (kind === 'owned_draft' || kind === 'owned_reference' || kind === 'owned_editorial') {
      owned.push({ kind: kind === 'owned_draft' ? 'draft' : kind === 'owned_reference' ? 'reference' : 'editorial',
        id: transferText(payload.id), payload: payload.payload as Json });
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
  return { rows, grants, exports, files, owned };
}

export async function restorePublishingArchive(db: PoolClient, archive: PublishingArchive, owner: string) {
  await db.query('SELECT id FROM workspaces WHERE id=$1 FOR UPDATE', [workspace]);
  await db.query(`LOCK TABLE ${Object.values(resources).map(({ table }) => table).join(', ')}, tree_members,
    tree_transfer_exports, tree_restored_group_grants IN SHARE ROW EXCLUSIVE MODE`);
  const { rows: [existing] } = await db.query<{ occupied: boolean }>(`SELECT EXISTS (SELECT 1 FROM tree_groups
    UNION ALL SELECT 1 FROM documents UNION ALL SELECT 1 FROM tree_collections UNION ALL SELECT 1 FROM publications
    UNION ALL SELECT 1 FROM publishing_restored_ownership) AS occupied`);
  if (existing!.occupied) throw new PublishingError(409, 'Restore requires an empty TreeSeed installation.');

  for (const kind of kinds) {
    const input = archive.rows[kind] ?? [];
    if (!input.length) continue;
    if (kind === 'homepage') {
      if (input.length !== 1) throw invalidTransfer();
      await db.query(`UPDATE publishing_homepage_collections SET slugs=h.slugs,revision=h.revision
        FROM jsonb_populate_record(NULL::publishing_homepage_collections,$1) h`, [JSON.stringify(input[0])]);
      continue;
    }
    if (kind === 'evidence_record') {
      await db.query(`INSERT INTO publishing_evidence_records (id,group_id,kind,identity,removed_at,updated_at)
        SELECT id,group_id,kind,identity,removed_at,updated_at FROM jsonb_populate_recordset(NULL::publishing_evidence_records,$1)`, [JSON.stringify(input)]);
      continue;
    }
    if (kind === 'evidence_revision') {
      const byId = new Map((archive.files ?? []).map(file => [file.revision, file]));
      const metadata = new Set(input.map(row => String(row.id)));
      if ([...byId.keys()].some(id => !metadata.has(id))) throw invalidTransfer('An archived file has no evidence revision.');
      for (const row of input) {
        const file = byId.get(String(row.id));
        const data = row.data as EvidenceRevision['data'];
        validateEvidenceLocations(data);
        const bytes = file ? verifyArchiveBlob(file.base64, file.sha256, invalidTransfer) : null;
        if (bytes && file) {
          checkedFile(data, bytes);
          if (file.mediaType !== data.mime) throw invalidTransfer('An archived file has a different media type.');
        }
        await db.query('INSERT INTO publishing_evidence_revisions (id,record_id,data,bytes) VALUES ($1,$2,$3,$4)', [row.id,row.record_id,data,bytes]);
      }
      await db.query(`UPDATE publishing_evidence_records v SET current_revision=r.current_revision,parent_id=r.parent_id,folder_id=r.folder_id
        FROM jsonb_populate_recordset(NULL::publishing_evidence_records,$1) r WHERE r.id=v.id`, [JSON.stringify(archive.rows.evidence_record)]);
      continue;
    }
    if (kind === 'release') await stageRestoredPublicationPreviews(db, workspace, input.map(row => transferText(row.preview_id)));
    if (kind === 'disposition') {
      await db.query(`INSERT INTO publishing_release_dispositions
        (id,collection_id,release_id,change,impact,digest,successor_digest,expires_at,applied_at,successor_id,receipt)
        SELECT id,collection_id,release_id,change,impact,digest,successor_digest,expires_at,applied_at,successor_id,receipt
        FROM jsonb_populate_recordset(NULL::publishing_release_dispositions, $1)`, [JSON.stringify(input)]);
      continue;
    }
    if (kind === 'group') {
      await db.query(`INSERT INTO tree_groups (id,name,stable_id,description,position) SELECT id,name,stable_id,COALESCE(description,''),COALESCE(position,0)
        FROM jsonb_populate_recordset(NULL::tree_groups, $1)`, [JSON.stringify(input)]);
      continue;
    }
    const { table } = resources[kind];
    if (input.some(row => 'workspace_id' in row && row.workspace_id !== workspace)) throw invalidTransfer();
    // Table names are selected from the inventory above. Archive values are data parameters.
    const override = kind === 'release' ? 'OVERRIDING SYSTEM VALUE' : '';
    const order = kind === 'edition' ? 'ORDER BY document_id, number' : '';
    await db.query(`INSERT INTO ${table} ${override} SELECT * FROM jsonb_populate_recordset(NULL::${table}, $1) ${order}`, [JSON.stringify(input)]);
  }

  await validateArchiveRelations(db);
  await stageOwnedPublishing(db, archive.owned ?? []);

  for (const grant of archive.grants) await db.query(`INSERT INTO tree_restored_group_grants (group_id,email,role) VALUES ($1,$2,$3)`,
    [grant.group_id, grant.email, grant.role]);
  await db.query(`WITH matching AS (
    SELECT g.group_id, u.id, g.role, g.email FROM tree_restored_group_grants g
    JOIN tree_users u ON lower(u.email)=g.email WHERE (SELECT count(*) FROM tree_users a WHERE lower(a.email)=g.email)=1
  ), applied AS (
    INSERT INTO tree_members (group_id,user_id,role) SELECT group_id,id,role FROM matching RETURNING group_id,user_id
  ) DELETE FROM tree_restored_group_grants g USING matching m, applied a WHERE m.group_id=g.group_id AND m.email=g.email
    AND a.group_id=m.group_id AND a.user_id=m.id`);
  await claimRestoredPublishing(db);
  for (const item of archive.exports) {
    await db.query(`INSERT INTO tree_transfer_exports (id,group_id,profile,owner_id,created_at,sha256,bytes)
      VALUES ($1,$2,'current_edition',$3,$4,$5,$6)`, [item.id, item.group_id, owner, item.created_at, item.sha256, Buffer.byteLength(item.base64, 'base64')]);
  }
}

export async function validateArchiveRelations(db: Pick<PoolClient,'query'>) {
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
        OR (NOT (p.payload ? 'artifactAt') AND e.content->>'bodyMarkdown' IS DISTINCT FROM pin->>'markdown')
        OR (pin->>'related' IS NOT NULL AND (pin->>'related' IS DISTINCT FROM e.content->>'related'
          OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p.payload->'manifest') related WHERE related->>'id'=pin->>'related')))
    UNION ALL SELECT 1 FROM publications p WHERE jsonb_typeof(p.payload->'manifest') IS DISTINCT FROM 'array'
      OR p.payload->>'title' IS NULL OR p.payload->>'markdown' IS NULL OR jsonb_array_length(p.payload->'manifest') NOT BETWEEN 1 AND 100
    UNION ALL SELECT 1 FROM publishing_evidence_records r LEFT JOIN publishing_evidence_revisions v ON v.id=r.current_revision
      LEFT JOIN publishing_evidence_records p ON p.id=r.parent_id LEFT JOIN publishing_evidence_records f ON f.id=r.folder_id
      WHERE v.record_id IS DISTINCT FROM r.id OR (r.parent_id IS NOT NULL AND (r.kind<>'passage' OR p.kind<>'source' OR p.group_id<>r.group_id))
        OR (r.folder_id IS NOT NULL AND (f.kind<>'folder' OR f.group_id<>r.group_id))
    UNION ALL SELECT 1 FROM publishing_evidence_revisions v JOIN publishing_evidence_records r ON r.id=v.record_id
      WHERE (r.kind='file') IS DISTINCT FROM (v.bytes IS NOT NULL)
        OR (v.data ? 'file' AND NOT EXISTS (SELECT 1 FROM publishing_evidence_revisions f
          JOIN publishing_evidence_records item ON item.id=f.record_id
          WHERE f.id::text=v.data->>'file' AND item.group_id=r.group_id AND item.kind='file'))
    UNION ALL SELECT 1 FROM publishing_evidence_uses u JOIN document_editions e ON e.id=u.edition_id
      JOIN documents b ON b.id=e.document_id JOIN publishing_evidence_records r ON r.id=u.source_id
      WHERE b.id<>u.book_id OR b.team_id<>r.group_id::text OR r.kind<>'source'
    UNION ALL SELECT 1 FROM publishing_collection_proposals p JOIN tree_collections c ON c.id=p.collection_id
      LEFT JOIN publications b ON b.id=p.base_release_id
      WHERE (b.id IS NOT NULL AND b.slug<>c.slug) OR EXISTS (SELECT 1 FROM unnest(p.editions) pin(id)
        LEFT JOIN document_editions e ON e.id=pin.id LEFT JOIN documents d ON d.id=e.document_id
        WHERE d.team_id IS DISTINCT FROM c.group_id::text)
    UNION ALL SELECT 1 FROM publishing_homepage_collections h CROSS JOIN LATERAL unnest(h.slugs) AS promotion(slug)
      WHERE NOT EXISTS (SELECT 1 FROM tree_collections c WHERE c.slug=promotion.slug)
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

}

export async function validateArchivedReleases(db: Pick<PoolClient,'query'>, archive: PublishingArchive,
  evidence: import('cordis').Context['publishingEvidence'] | undefined) {
  const collections = new Map(archive.rows.collection.map(row => [String(row.slug), row]));
  const editions = new Map(archive.rows.edition.map(row => [row.id, row]));
  for (const release of archive.rows.release) {
    const snapshot = release.payload as PublicReleaseSnapshot;
    if (!snapshot.artifactAt) continue;
    const entry = collections.get(String(release.slug));
    if (!entry) throw invalidTransfer('A saved release is missing its collection.');
    const manifest: Edition[] = snapshot.manifest.map(item => {
      const exact = editions.get(item.id);
      const content = exact?.content as { bodyMarkdown?: string } | undefined;
      if (typeof content?.bodyMarkdown !== 'string') throw invalidTransfer('A saved release is missing its exact edition.');
      return { ...item, markdown: content.bodyMarkdown };
    });
    const { snapshot: actual } = await collectionPublicProjection(db, entry as unknown as import('./collections.ts').Collection,
      manifest, String(release.id), new Date(snapshot.artifactAt), evidence);
    if (digestJson(actual) !== digestJson(snapshot)) throw invalidTransfer('A restored release does not match its exact published content or file bytes.');
  }
}

export function finishPublishingRestore(db: PoolClient) {
  return advanceArchiveSequence(db, { name: 'publications', resource: 'release' }, 'publication_sequence');
}
