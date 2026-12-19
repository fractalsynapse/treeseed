import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Pool, PoolClient } from 'pg';
import { inTransaction } from './postgres.ts';

type Migration = { name: string; sql: string; checksum: string };
export type MigrationFile = { id: string; filename: string; checksum: string };

async function appliedMigrations(db: Pick<Pool, 'query'>, migrations: Migration[]) {
  const { rows } = await db.query<{ name: string; checksum: string }>(
    'SELECT name, checksum FROM treeseed_schema_migrations ORDER BY sequence');
  for (const [index, row] of rows.entries()) {
    const expected = migrations[index];
    if (expected?.name !== row.name || expected.checksum !== row.checksum) {
      if (index === 0) throw new Error(`Migration ${row.name} differs from the applied history for the current baseline. Start with a fresh database and restore a logical backup.`);
      throw new Error(`Migration ${row.name} differs from the applied history.`);
    }
  }
  return rows.length;
}

async function readMigrationFiles(files: MigrationFile[]): Promise<Migration[]> {
  return Promise.all(files.map(async ({ id: name, filename, checksum }) => {
    const sql = await readFile(filename, 'utf8');
    if (createHash('sha256').update(sql).digest('hex') !== checksum) {
      throw new Error(`Migration ${name} differs from the locked profile.`);
    }
    return { name, sql, checksum };
  }));
}

export async function checkMigrationFiles(pool: Pool, files: MigrationFile[]) {
  const migrations = await readMigrationFiles(files);
  if (await appliedMigrations(pool, migrations) !== migrations.length) {
    throw new Error('Apply the remaining database migrations before starting TreeSeed.');
  }
}

export async function prepareMigrationFiles(
  pool: Pool, files: MigrationFile[], prepare: (transaction: PoolClient) => Promise<void>,
) {
  await applyMigrations(pool, await readMigrationFiles(files), prepare);
}

async function applyMigrations(
  pool: Pool, migrations: Migration[], prepare: (transaction: PoolClient) => Promise<void>,
) {
  await inTransaction(pool, async client => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [759031059]);
    const { rows: [history] } = await client.query<{ obsolete: string | null }>(
      "SELECT to_regclass('public.schema_migrations') AS obsolete");
    if (history?.obsolete) throw new Error('The database has an obsolete migration ledger. Start with a fresh database.');
    await client.query('CREATE TABLE IF NOT EXISTS treeseed_schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, sequence bigint GENERATED ALWAYS AS IDENTITY)');
    const applied = await appliedMigrations(client, migrations);
    for (const migration of migrations.slice(applied)) {
      await client.query(migration.sql);
      await client.query('INSERT INTO treeseed_schema_migrations (name, checksum) VALUES ($1, $2)', [migration.name, migration.checksum]);
    }
    await prepare(client);
  });
}
