import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { checkDatabaseMigrations } from '../src/migrations.ts';

test('readiness requires the full ordered migration history with matching checksums', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'treeseed-migration-check-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const migrations = [{ name: '001_initial.sql', sql: 'SELECT 1;' }, { name: '002_release.sql', sql: 'SELECT 2;' }];
  await Promise.all(migrations.map(({ name, sql }) => writeFile(join(directory, name), sql)));
  const rows = migrations.map(({ name, sql }) => ({ name, checksum: createHash('sha256').update(sql).digest('hex') }));
  const database = (applied: typeof rows) => ({ query: async () => ({ rows: applied }) }) as unknown as Pool;

  await checkDatabaseMigrations(database(rows), directory);
  await assert.rejects(checkDatabaseMigrations(database(rows.slice(0, 1)), directory), /remaining database migrations/);
  await assert.rejects(checkDatabaseMigrations(database([{ ...rows[0]!, checksum: 'invalid' }]), directory), /differs from the applied history/);
});
