import type { Pool } from 'pg';
import { definePlugin } from '../../sdk/src/sdk.ts';
import { createPool } from './postgres.ts';
import { checkMigrationFiles } from './migrations.ts';

declare module 'cordis' {
  interface Context {
    publishingDatabase: Pool;
  }
}

export default definePlugin({
  provides: ['publishingDatabase'],
  migrations: ['./../../../config/postgres/migrations/001_publishing_core.sql'],
  async apply(ctx) {
    const pool = createPool();
    ctx.effect(() => () => pool.end());
    const files = ctx.treeseedProfile.migrations;
    if (ctx.treeseedMode !== 'migrate') await checkMigrationFiles(pool, files);
    ctx.provide('publishingDatabase', pool);
  },
  readiness(ctx) {
    return () => checkMigrationFiles(ctx.publishingDatabase, ctx.treeseedProfile.migrations);
  },
});
