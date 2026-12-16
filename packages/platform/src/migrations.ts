import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { inTransaction } from './postgres.ts';

type Migration = { name: string; sql: string; checksum: string };
export type MigrationFile = { id: string; filename: string; checksum: string };

async function readMigrations(directory: string) {
  const files = (await readdir(directory)).filter((file) => /^\d{3}_[a-z_]+\.sql$/.test(file)).sort();
  if (!files.length || new Set(files.map((file) => file.slice(0, 3))).size !== files.length) {
    throw new Error('Migrations must have unique, ordered numbers.');
  }
  return Promise.all(files.map(async (name) => {
    const sql = await readFile(resolve(directory, name), 'utf8');
    return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
  }));
}

async function appliedMigrations(db: Pick<Pool, 'query'>, migrations: Migration[], order = 'name') {
  const { rows } = await db.query<{ name: string; checksum: string }>(
    order === 'sequence' ? 'SELECT name, checksum FROM schema_migrations ORDER BY sequence'
      : 'SELECT name, checksum FROM schema_migrations ORDER BY name');
  const applied = new Set<string>();
  const expected = new Map(migrations.map(migration => [migration.name, migration.checksum]));
  for (const [index, row] of rows.entries()) {
    const checksum = order === 'sequence' ? expected.get(row.name)
      : migrations[index]?.name === row.name ? migrations[index].checksum : undefined;
    if (checksum !== row.checksum) throw new Error(`Migration ${row.name} differs from the applied history.`);
    applied.add(row.name);
  }
  return applied;
}

export async function checkDatabaseMigrations(pool: Pool, directory: string) {
  const migrations = await readMigrations(directory);
  if ((await appliedMigrations(pool, migrations)).size !== migrations.length) {
    throw new Error('Apply the remaining database migrations before starting TreeSeed.');
  }
}

export function prepareDatabase(pool: Pool, directory: string, prepare: (transaction: PoolClient) => Promise<void>) {
  return readMigrations(directory).then(migrations => applyMigrations(pool, migrations, prepare));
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
  if ((await appliedMigrations(pool, migrations, 'sequence')).size !== migrations.length) {
    throw new Error('Apply the remaining database migrations before starting TreeSeed.');
  }
}

export async function prepareMigrationFiles(
  pool: Pool, files: MigrationFile[], prepare: (transaction: PoolClient) => Promise<void>,
) {
  await applyMigrations(pool, await readMigrationFiles(files), prepare, 'sequence');
}

async function applyMigrations(
  pool: Pool, migrations: Migration[], prepare: (transaction: PoolClient) => Promise<void>, order = 'name',
) {
  await inTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [759031059]);
    await client.query(order === 'sequence'
      ? 'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, sequence bigint GENERATED ALWAYS AS IDENTITY)'
      : 'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, checksum text NOT NULL)');
    const applied = await appliedMigrations(client, migrations, order);
    for (const migration of migrations) {
      if (applied.has(migration.name)) continue;
      await client.query(migration.sql);
      await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [migration.name, migration.checksum]);
    }

    await prepare(client);
  });
}
