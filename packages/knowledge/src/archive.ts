import type { ReleaseService } from '../../publication/src/release-service.ts';
import type { DocumentVersions } from './documents.ts';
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

type ArchiveScope = { workspace: string; byId?: boolean; withinWorkspace?: boolean; restriction?: 'recorded' | 'saved' | 'finished' | 'released' };
type ArchivePresence = 'configured' | 'recorded';

export type ArchiveRecordStore = {
  schemaRelation: string;
  ids(db: PoolClient): Promise<string[]>;
  read(db: PoolClient, keys: string[], columns: string[], scope: ArchiveScope): AsyncIterable<ArchiveStorageRow[]>;
  resolve(db: PoolClient, keys: string[], columns: string[], values: (string | null)[][]): Promise<(string[] | null)[]>;
  hasRows(db: PoolClient, predicate?: ArchivePresence): Promise<boolean>;
  insert(db: PoolClient, columns: string[], rows: ArchiveStorageRow[], structured: ReadonlySet<string>, overriding: boolean): Promise<void>;
  advance(db: PoolClient, column: string): Promise<void>;
};

export type ArchiveBinding = { name: string; resource?: keyof typeof coreTables; records?: ArchiveRecordStore };
export type ArchiveRelation = ArchiveBinding & {
  keys: string[];
  columns: string[];
  supplement?: {
    key: string;
    fields: readonly string[];
    read(db: PoolClient, ids: readonly string[]): Promise<ReadonlyMap<string, ArchiveStorageRow>>;
  };
};
export type ArchiveReference = { from: string[]; to: string[]; target: ArchiveRelation };

const identifier = (value: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(value)) throw new Error('Invalid archive schema identifier.');
  return value;
};

const shared = new Map(Object.entries(coreTables).map(([key, name]) => [key, postgresRecords(name)]));

function archiveRecords(binding: ArchiveBinding) {
  const store = binding.resource ? shared.get(binding.resource) : binding.records;
  if (!store || (binding.resource && binding.records)) throw new Error('Choose exactly one archive record source.');
  return store;
}

/** Bind an extension-owned relation to the logical archive graph. */
export function postgresArchiveRecords(name: string): ArchiveRecordStore {
  if ((Object.values(coreTables) as string[]).includes(name)) throw new Error('Use the TreeSeed archive resource contract.');
  return postgresRecords(name);
}

export async function inspectArchiveSchema(db: Pick<PoolClient, 'query'>, bindings: readonly ArchiveBinding[], exclusions: ReadonlySet<string>) {
  const names = new Map(bindings.map(binding => [archiveRecords(binding).schemaRelation, binding.name]));
  const { rows: tables } = await db.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname='public'");
  const infrastructure = new Set(['installation_workspace', 'idempotent_writes', 'publication_previews',
    'treeseed_schema_migrations', 'tree_users', 'browser_sessions', 'oidc_handoffs', 'tree_members', 'tree_collections',
    'tree_content_artifacts', 'tree_knowledge_publications', 'tree_knowledge_connections', 'tree_knowledge_imports']);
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
  return archiveRecords(table).ids(db);
}

export async function* readArchiveTable(db: PoolClient, table: ArchiveRelation, references: readonly ArchiveReference[], scope: ArchiveScope, openEdition?: DocumentVersions['openedEdition'], openRelease?: ReleaseService['openedRelease']) {
  const supplement = table.supplement;
  const supplementalFields = new Set(supplement?.fields);
  const columns = table.columns.filter(column => !supplementalFields.has(column));
  for await (const rows of archiveRecords(table).read(db, table.keys, columns, scope)) {
    if (openEdition && table.resource === 'edition' && columns.includes('content')) {
      const { rows: editions } = await db.query<{ id: string; content_location: object | null }>(
        "SELECT id,to_jsonb(e)->'content_location' AS content_location FROM document_editions e WHERE id=ANY($1::text[])", [rows.map(row => row.id)]);
      const locators = new Map(editions.map(row => [row.id, row.content_location]));
      for (const row of rows) {
        const locator = locators.get(row.id ?? '');
        if (locator) {
          const edition = await openEdition({ content_location: locator, content: undefined as object | undefined });
          row.content = JSON.stringify(edition.content);
        }
      }
    }
    if (openRelease && table.resource === 'release' && columns.includes('payload')) {
      const { rows: releases } = await db.query<{ id: string; payload_location: object | null }>(
        "SELECT id,to_jsonb(p)->'payload_location' AS payload_location FROM publications p WHERE id=ANY($1::text[])", [rows.map(row => row.id)]);
      const locators = new Map(releases.map(row => [row.id, row.payload_location]));
      for (const row of rows) {
        const locator = locators.get(row.id ?? '');
        if (locator) {
          const release = await openRelease({ payload_location: locator, payload: undefined as object | undefined });
          row.payload = JSON.stringify(release.payload);
        }
      }
    }
    if (supplement) {
      const fieldsById = await supplement.read(db, rows.map(row => row[supplement.key]!));
      for (const row of rows) {
        const extra = fieldsById.get(row[supplement.key]!);
        for (const column of supplement.fields) row[column] = extra?.[column] ?? null;
      }
    }

    const targets = await Promise.all(references.map(({ from, to, target }) =>
      archiveRecords(target).resolve(db, target.keys, to, rows.map(row => from.map(column => row[column])))));
    for (const [index, data] of rows.entries()) yield { data, targets: targets.map(matches => matches[index] ?? null) };
  }
}

export async function archiveHasRows(db: PoolClient, tables: readonly (ArchiveBinding & { predicate?: ArchivePresence })[]) {
  for (const binding of tables) {
    if (await archiveRecords(binding).hasRows(db, binding.predicate)) return true;
  }
  return false;
}

export async function readArchiveJsonColumns(db: PoolClient, bindings: readonly ArchiveBinding[]) {
  const names = new Map(bindings.map(binding => [archiveRecords(binding).schemaRelation, binding.name]));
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
  return archiveRecords(table).insert(db, columns, rows, structured, overriding);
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
  return archiveRecords(table).advance(db, column);
}

async function advanceSequence(db: PoolClient, name: string, column: string) {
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


function postgresRecords(name: string): ArchiveRecordStore {
  identifier(name);
  return {
    schemaRelation: name,
    async ids(db) {
      const { rows } = await db.query<{ id: string }>(`SELECT id FROM ${name}`);
      return rows.map(row => row.id);
    },
    async *read(db, keys, columns, scope) {
      const predicates: string[] = [];
      const params = scope.byId || scope.withinWorkspace ? [scope.workspace] : [];
      if (scope.byId) predicates.push('t.id=$1');
      else if (scope.withinWorkspace) predicates.push('t.workspace_id=$1');
      if (scope.restriction === 'recorded') predicates.push('t.receipt IS NOT NULL');
      if (scope.restriction === 'saved') predicates.push("t.state='saved'");
      if (scope.restriction === 'finished') predicates.push("t.state IN ('ready','failed')");
      if (scope.restriction === 'released') predicates.push(`NOT EXISTS (
        SELECT 1 FROM ${coreTables.xmlSeries} s WHERE s.id=t.series_id AND s.profile='template' AND s.audience='public'
        AND NOT EXISTS (SELECT 1 FROM ${coreTables.xmlTemplateRelease} r WHERE r.snapshot_id=t.id))`);
      const projection = columns.map(column => `'${identifier(column)}', t.${column}::text`).join(',');
      const select = `SELECT json_build_object(${projection}) AS data FROM ${name} t
        WHERE ${predicates.join(' AND ') || 'true'} ORDER BY ${keys.map(key => `t.${identifier(key)}`).join(',')}`;
      await db.query(`DECLARE historical_rows NO SCROLL CURSOR FOR ${select}`, params);
      let failed = false;
      try {
        for (;;) {
          const { rows } = await db.query<{ data: ArchiveStorageRow }>('FETCH FORWARD 200 FROM historical_rows');
          if (!rows.length) break;
          yield rows.map(row => row.data);
        }
      } catch (error) {
        failed = true;
        throw error;
      } finally {
        const close = db.query('CLOSE historical_rows');
        if (failed) await close.catch(() => {});
        else await close;
      }
    },
    async resolve(db, keys, columns, values) {
      const matches = columns.map(column => `p.${identifier(column)}=typed.${column}`).join(' AND ');
      const key = keys.map(column => `p.${identifier(column)}::text`).join(',');
      const input = values.map(parts => Object.fromEntries(columns.map((column, index) => [column, parts[index]])));
      const { rows } = await db.query<{ target: string[] | null }>(`
        SELECT (SELECT json_build_array(${key}) FROM ${name} p WHERE ${matches}) AS target
        FROM json_array_elements($1::json) WITH ORDINALITY q(parts, ordinality)
        CROSS JOIN LATERAL json_populate_record(NULL::${name},q.parts) typed
        ORDER BY q.ordinality`, [JSON.stringify(input)]);
      return rows.map(row => row.target);
    },
    async hasRows(db, predicate) {
      const where = predicate === 'configured' ? " WHERE state<>'unconfigured'" : predicate === 'recorded' ? ' WHERE receipt IS NOT NULL' : '';
      const { rows: [row] } = await db.query<{ exists: boolean }>(`SELECT EXISTS (SELECT 1 FROM ${name}${where})`);
      return row.exists;
    },
    insert: (db, columns, rows, structured, overriding) => writeRows(db, name, columns, rows, structured, overriding),
    advance: (db, column) => advanceSequence(db, name, column),
  };
}
