import { fileURLToPath } from 'node:url';
import type { Pool, PoolClient } from 'pg';
import { prepareDatabase as applyMigrations } from '../../platform/src/migrations.ts';

const defaultDirectory = fileURLToPath(new URL('../../../config/postgres/migrations/', import.meta.url));

export function prepareDatabase(pool: Pool, directory = defaultDirectory, prepare: (transaction: PoolClient) => Promise<void>) {
  return applyMigrations(pool, directory, prepare);
}
