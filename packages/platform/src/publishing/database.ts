import { definePlugin } from '../sdk.ts';
import { createPool } from '../postgres.ts';
import { checkMigrationFiles } from '../migrations.ts';
import { checkPublishingMigrations } from './migrate.ts';
import type {} from './services.ts';

export default definePlugin({
  async mount(ctx) {
    const pool = createPool();
    ctx.effect(() => () => pool.end());
    const files = ctx.treeseedProfile.migrations;
    if (files.length) await checkMigrationFiles(pool, files);
    else await checkPublishingMigrations(pool);
    await pool.query('SELECT 1 FROM tree_groups LIMIT 1');
    ctx.provide('publishingDatabase', pool);
  },
});
