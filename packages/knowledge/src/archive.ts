import type { PoolClient } from 'pg';

export type ArchiveStorageRow = Record<string, string | null>;
const coreTables = {
  workspace: 'workspaces',
  workspaceGroup: 'tree_groups',
  document: 'documents',
  edition: 'document_editions',
  effectiveEdition: 'effective_editions',
  series: 'publication_series',
  release: 'publications',
  releaseAudit: 'publication_audit',
  importedEdition: 'imported_public_editions',
  markdownExport: 'knowledge_exports',
  xmlSeries: 'knowledge_xml_series',
  xmlSnapshot: 'knowledge_xml_snapshots',
  participant: 'workspace_participants',
  participantIdentity: 'participant_identities',
  verifiedAddress: 'bundled_verified_addresses',
  identityConnection: 'identity_connections',
  identityRecoveryCase: 'identity_recovery_cases',
  identityRecoveryProof: 'identity_recovery_proofs',
  accountSignInChange: 'account_sign_in_changes',
  organizationSettingsEvent: 'organization_settings_events',
  brandAsset: 'organization_brand_assets',
  organizationPresentationEvent: 'organization_presentation_events',
  organizationSignIn: 'organization_sign_in',
  authorityGrant: 'authority_grants',
  agentGrant: 'agent_grants',
  project: 'progress_projects',
  noticePreference: 'notice_preferences',
  noticeRead: 'notice_reads',
  xmlTemplate: 'knowledge_xml_templates',
  xmlTemplateRelease: 'knowledge_xml_template_releases',
  xmlBackupJob: 'knowledge_xml_backup_jobs',
  xmlImport: 'knowledge_xml_imports',
  xmlBackupRecipe: 'knowledge_xml_backup_recipes',
} as const;

export type ArchiveBinding = { name: string; resource?: keyof typeof coreTables };
export type ArchiveRelation = ArchiveBinding & {
  keys: string[];
  columns: string[];
  supplement?: { fields: string[]; join: string };
};
export type ArchiveReference = { from: string[]; to: string[]; target: ArchiveRelation };

const identifier = (value: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(value)) throw new Error('Invalid archive schema identifier.');
  return value;
};

function physicalTable(binding: ArchiveBinding) {
  if (binding.resource) return coreTables[binding.resource];
  const name = identifier(binding.name);
  if ((Object.values(coreTables) as string[]).includes(name)) throw new Error('Use the TreeSeed archive resource contract.');
  return name;
}

function readSource(relation: ArchiveRelation) {
  const name = physicalTable(relation);
  if (!relation.supplement) return name;
  const { fields, join } = relation.supplement;
  return `(SELECT core.*, ${fields.map(identifier).map(column => `extension.${column}`).join(',')} FROM ${name} core ${join})`;
}

export async function inspectArchiveSchema(db: Pick<PoolClient, 'query'>, bindings: readonly ArchiveBinding[], exclusions: ReadonlySet<string>) {
  const names = new Map(bindings.map(binding => [physicalTable(binding), binding.name]));
  const { rows: tables } = await db.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname='public'");
  const infrastructure = new Set(['installation_workspace', 'idempotent_writes', 'publication_previews',
    'treeseed_schema_migrations', 'tree_users', 'browser_sessions', 'oidc_handoffs', 'tree_members', 'tree_collections']);
  if (tables.some(({ tablename }) => !names.has(tablename) && !infrastructure.has(tablename) && !exclusions.has(tablename))) {
    throw new Error('The database contains records without an archive disposition.');
  }
  if ([...names.keys()].some(name => !tables.some(row => row.tablename === name))) {
    throw new Error('The database is missing a selected archive resource.');
  }
  const { rows } = await db.query<{ source: string; target: string; from: string[]; to: string[] }>(`
    SELECT s.relname AS source, t.relname AS target, array_agg(a.attname::text ORDER BY k.ordinal) AS "from",
      array_agg(b.attname::text ORDER BY k.ordinal) AS "to"
    FROM pg_constraint c JOIN pg_class s ON s.oid=c.conrelid JOIN pg_class t ON t.oid=c.confrelid
    CROSS JOIN LATERAL unnest(c.conkey,c.confkey) WITH ORDINALITY k(sa,ta,ordinal)
    JOIN pg_attribute a ON a.attrelid=s.oid AND a.attnum=k.sa JOIN pg_attribute b ON b.attrelid=t.oid AND b.attnum=k.ta
    WHERE c.contype='f' AND c.connamespace='public'::regnamespace GROUP BY c.oid,s.relname,t.relname ORDER BY c.oid`);
  return rows.flatMap(edge => {
    const source = names.get(edge.source);
    const target = names.get(edge.target);
    return source && target ? [{ ...edge, source, target }] : [];
  });
}

// Archive descriptors keep logical wire names separate from the storage selected by TreeSeed.
export async function readArchiveIds(db: PoolClient, table: ArchiveBinding) {
  const { rows } = await db.query<{ id: string }>(`SELECT id FROM ${physicalTable(table)}`);
  return rows.map(row => row.id);
}

export async function* readArchiveTable(db: PoolClient, table: ArchiveRelation, references: readonly ArchiveReference[],
  scope: { where: string; params: unknown[] },
) {
  const name = readSource(table);
  const refs = references.map(({ from, to, target }) => {
    const conditions = from.map((column, i) => `p.${identifier(to[i])}=t.${identifier(column)}`).join(' AND ');
    return `(SELECT json_build_array(${target.keys.map(key => `p.${identifier(key)}::text`).join(',')})
      FROM ${readSource(target)} p WHERE ${conditions})`;
  });
  const columns = table.columns.map(column => `'${identifier(column)}', t.${column}::text`);
  const select = `SELECT json_build_object(${columns.join(',')}) AS data, json_build_array(${refs.join(',')}) AS targets
    FROM ${name} t WHERE ${scope.where} ORDER BY ${table.keys.map(key => `t.${identifier(key)}`).join(',')}`;
  await db.query(`DECLARE historical_rows NO SCROLL CURSOR FOR ${select}`, scope.params);
  let failed = false;
  try {
    for (;;) {
      const { rows } = await db.query<{ data: ArchiveStorageRow; targets: (string[] | null)[] }>('FETCH FORWARD 200 FROM historical_rows');
      if (!rows.length) break;
      yield* rows;
    }
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    const close = db.query('CLOSE historical_rows');
    if (failed) await close.catch(() => {});
    else await close;
  }
}

export async function archiveHasRows(db: PoolClient, tables: readonly (ArchiveBinding & { predicate?: 'configured' | 'recorded' })[]) {
  const queries = tables.map(({ predicate, ...binding }) => {
    const where = predicate === 'configured' ? " WHERE state<>'unconfigured'" : predicate === 'recorded' ? ' WHERE receipt IS NOT NULL' : '';
    return `EXISTS (SELECT 1 FROM ${physicalTable(binding)}${where})`;
  });
  const { rows: [row] } = await db.query<{ exists: boolean }>(`SELECT (${queries.join(' OR ') || 'false'}) AS exists`);
  return row.exists;
}

export async function readArchiveJsonColumns(db: PoolClient, bindings: readonly ArchiveBinding[]) {
  const names = new Map(bindings.map(binding => [physicalTable(binding), binding.name]));
  const { rows } = await db.query<{ table_name: string; column_name: string }>(`SELECT table_name,column_name
    FROM information_schema.columns WHERE table_schema='public' AND udt_name IN ('json','jsonb')`);
  return rows.flatMap(row => {
    const table = names.get(row.table_name);
    return table ? [{ ...row, table_name: table }] : [];
  });
}

export function archivedJson(columns: readonly string[], structured: ReadonlySet<string>, row: 'data' | '$2::json') {
  return `json_build_object(${columns.flatMap(key => {
    const column = identifier(key);
    return [`'${column}'`, structured.has(column) ? `(${row}->>'${column}')::json` : `${row}->'${column}'`];
  }).join(',')})`;
}

export async function insertArchiveRows(db: PoolClient, table: ArchiveBinding, columns: string[], rows: ArchiveStorageRow[],
  structured: ReadonlySet<string>, overriding = false,
) {
  return writeRows(db, physicalTable(table), columns, rows, structured, overriding);
}

async function writeRows(db: PoolClient, name: string, columns: string[], rows: ArchiveStorageRow[],
  structured: ReadonlySet<string>, overriding = false,
) {
  if (!rows.length) return;
  const names = columns.map(identifier);
  await db.query(`INSERT INTO ${name} (${names.join(',')}) ${overriding ? 'OVERRIDING SYSTEM VALUE' : ''}
    SELECT ${names.map(column => 'typed.' + column).join(',')} FROM json_array_elements($1::json) data
    CROSS JOIN LATERAL json_populate_record(NULL::${name},${archivedJson(names, structured, 'data')}) typed`, [JSON.stringify(rows)]);
}

export async function advanceArchiveSequence(db: PoolClient, table: ArchiveBinding, column: string) {
  const name = physicalTable(table);
  const key = identifier(column);
  const { rows: [row] } = await db.query<{ next: string; sequence: string }>(
    `SELECT (COALESCE(max(${key}),0)+1)::text AS next, pg_get_serial_sequence('${name}','${key}') AS sequence FROM ${name}`);
  if (!/^public\.[a-z_]+_seq$/.test(row.sequence) || !/^[1-9][0-9]*$/.test(row.next)) throw new Error('Restored sequence cannot be advanced.');
  await db.query(`ALTER SEQUENCE ${row.sequence} RESTART WITH ${row.next}`);
}

export function stageRestoredPublicationPreviews(db: PoolClient, workspace: string, ids: (string | null)[]) {
  return writeRows(db, 'publication_previews', ['id','workspace_id','creator_id','preview','expires_at'],
    ids.map(id => ({ id, workspace_id: workspace, creator_id: 'restored-history', preview: '{}', expires_at: '1970-01-01T00:00:00Z' })),
    new Set(['preview']));
}
