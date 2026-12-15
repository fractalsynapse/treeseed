import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { inTransaction } from './postgres.ts';

export async function prepareDatabase(pool: Pool, directory: string, prepare: (transaction: PoolClient) => Promise<void>) {
  const files = (await readdir(directory)).filter((file) => /^\d{3}_[a-z_]+\.sql$/.test(file)).sort();
  if (!files.length || new Set(files.map((file) => file.slice(0, 3))).size !== files.length) {
    throw new Error('Migrations must have unique, ordered numbers.');
  }
  const migrations = await Promise.all(files.map(async (name) => {
    const sql = await readFile(resolve(directory, name), 'utf8');
    return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
  }));

  await inTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [759031059]);
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, checksum text NOT NULL)');
    const { rows } = await client.query<{ name: string; checksum: string }>('SELECT name, checksum FROM schema_migrations ORDER BY name');
    for (const [index, applied] of rows.entries()) {
      if (migrations[index]?.name !== applied.name || migrations[index].checksum !== applied.checksum) {
        throw new Error(`Migration ${applied.name} differs from the applied history.`);
      }
    }
    for (const migration of migrations.slice(rows.length)) {
      await client.query(migration.sql);
      await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [migration.name, migration.checksum]);
    }

    await prepare(client);
  });
}
