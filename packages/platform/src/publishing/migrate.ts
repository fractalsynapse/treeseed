import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { checkDatabaseMigrations, prepareDatabase } from '../migrations.ts';

const directory = fileURLToPath(new URL('../../assets/publishing/migrations/', import.meta.url));

export function migratePublishing(pool: Pool) {
  return prepareDatabase(pool, directory, async () => {});
}

export function checkPublishingMigrations(pool: Pool) {
  return checkDatabaseMigrations(pool, directory);
}
