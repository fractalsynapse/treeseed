import { migratePublishing } from '../packages/platform/src/publishing/migrate.ts';
import { createPool } from '../packages/platform/src/postgres.ts';

const pool = createPool();
try {
  await migratePublishing(pool);
} finally {
  await pool.end();
}
