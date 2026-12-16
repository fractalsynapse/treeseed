import type { PoolClient } from 'pg';

export type ArchiveStorageRow = Record<string, string | null>;
export type ArchiveRelation = { name: string; keys: string[]; columns: string[] };
export type ArchiveReference = { from: string[]; to: string[]; target: ArchiveRelation };

const identifier = (value: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(value)) throw new Error('Invalid archive schema identifier.');
  return value;
};

// Archive IDs and fields keep the product's wire representation. Only schema
// descriptors supplied by the application can determine relation names and columns.
export async function readArchiveIds(db: PoolClient, table: string) {
  const { rows } = await db.query<{ id: string }>(`SELECT id FROM ${identifier(table)}`);
  return rows.map(row => row.id);
}

export async function* readArchiveTable(db: PoolClient, table: ArchiveRelation, references: readonly ArchiveReference[],
  scope: { where: string; params: unknown[] },
) {
  const name = identifier(table.name);
  const refs = references.map(({ from, to, target }) => {
    const conditions = from.map((column, i) => `p.${identifier(to[i])}=t.${identifier(column)}`).join(' AND ');
    return `(SELECT json_build_array(${target.keys.map(key => `p.${identifier(key)}::text`).join(',')})
      FROM ${identifier(target.name)} p WHERE ${conditions})`;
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

export async function archiveHasRows(db: PoolClient, tables: readonly { name: string; predicate?: 'configured' | 'recorded' }[]) {
  const queries = tables.map(({ name, predicate }) => {
    const where = predicate === 'configured' ? " WHERE state<>'unconfigured'" : predicate === 'recorded' ? ' WHERE receipt IS NOT NULL' : '';
    return `EXISTS (SELECT 1 FROM ${identifier(name)}${where})`;
  });
  const { rows: [row] } = await db.query<{ exists: boolean }>(`SELECT (${queries.join(' OR ') || 'false'}) AS exists`);
  return row.exists;
}

export async function readArchiveJsonColumns(db: PoolClient) {
  const { rows } = await db.query<{ table_name: string; column_name: string }>(`SELECT table_name,column_name
    FROM information_schema.columns WHERE table_schema='public' AND udt_name IN ('json','jsonb')`);
  return rows;
}

export function archivedJson(columns: readonly string[], structured: ReadonlySet<string>, row: 'data' | '$2::json') {
  return `json_build_object(${columns.flatMap(key => {
    const column = identifier(key);
    return [`'${column}'`, structured.has(column) ? `(${row}->>'${column}')::json` : `${row}->'${column}'`];
  }).join(',')})`;
}

export async function insertArchiveRows(db: PoolClient, table: string, columns: string[], rows: ArchiveStorageRow[],
  structured: ReadonlySet<string>, overriding = false,
) {
  if (!rows.length) return;
  const name = identifier(table);
  const names = columns.map(identifier);
  await db.query(`INSERT INTO ${name} (${names.join(',')}) ${overriding ? 'OVERRIDING SYSTEM VALUE' : ''}
    SELECT ${names.map(column => 'typed.' + column).join(',')} FROM json_array_elements($1::json) data
    CROSS JOIN LATERAL json_populate_record(NULL::${name},${archivedJson(names, structured, 'data')}) typed`, [JSON.stringify(rows)]);
}

export async function advanceArchiveSequence(db: PoolClient, table: string, column: string) {
  const name = identifier(table);
  const key = identifier(column);
  const { rows: [row] } = await db.query<{ next: string; sequence: string }>(
    `SELECT (COALESCE(max(${key}),0)+1)::text AS next, pg_get_serial_sequence('${name}','${key}') AS sequence FROM ${name}`);
  if (!/^public\.[a-z_]+_seq$/.test(row.sequence) || !/^[1-9][0-9]*$/.test(row.next)) throw new Error('Restored sequence cannot be advanced.');
  await db.query(`ALTER SEQUENCE ${row.sequence} RESTART WITH ${row.next}`);
}

export function stageRestoredPublicationPreviews(db: PoolClient, workspace: string, ids: (string | null)[]) {
  return insertArchiveRows(db, 'publication_previews', ['id','workspace_id','creator_id','preview','expires_at'],
    ids.map(id => ({ id, workspace_id: workspace, creator_id: 'restored-history', preview: '{}', expires_at: '1970-01-01T00:00:00Z' })),
    new Set(['preview']));
}
