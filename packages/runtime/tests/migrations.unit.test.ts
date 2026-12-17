import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { checkMigrationFiles } from '../src/migrations.ts';

test('readiness requires the full ordered migration history with matching checksums', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'treeseed-migration-check-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const migrations = [{ name: '001_initial.sql', sql: 'SELECT 1;' }, { name: '002_release.sql', sql: 'SELECT 2;' }];
  await Promise.all(migrations.map(({ name, sql }) => writeFile(join(directory, name), sql)));
  const rows = migrations.map(({ name, sql }) => ({ name, checksum: createHash('sha256').update(sql).digest('hex') }));
  const files = rows.map(({name, checksum}) => ({ id: name, filename: join(directory, name), checksum }));
  const database = (applied: typeof rows) => ({ query: async () => ({ rows: applied }) }) as unknown as Pool;

  await checkMigrationFiles(database(rows), files);
  await assert.rejects(checkMigrationFiles(database([...rows].reverse()), files), /differs from the applied history/);
  await assert.rejects(checkMigrationFiles(database(rows.slice(0, 1)), files), /remaining database migrations/);
  await assert.rejects(checkMigrationFiles(database([{ ...rows[0]!, checksum: 'invalid' }]), files), /differs from the applied history/);
});
