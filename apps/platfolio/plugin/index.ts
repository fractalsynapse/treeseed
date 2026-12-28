import { defineRuntimeIntegration } from '@platfolio/plugin-sdk/runtime-integration';
import { Pool } from 'pg';
import { prepareCatalogSchema, requireR2Exports } from './migrations.ts';
import { postgresKnowledgeMarketplace } from './postgres.ts';
import { knowledgeMarketplace } from './marketplace.ts';
import { collectionProjection } from './projection.ts';
import { r2KnowledgeStorage } from './r2.ts';

export { collectionProjection } from './projection.ts';

export default defineRuntimeIntegration(context => {
  if (!context) throw new Error('TreeSeed Knowledge requires catalog settings from Platfolio.');
  const { installationId, settings } = context;
  const connectionString = settings['database-url'];
  if (!connectionString) throw new Error('Configure Platfolio’s PostgreSQL database for Knowledge.');
  const storage = r2KnowledgeStorage(installationId, settings);
  const pool = new Pool({ connectionString, max: 4, connectionTimeoutMillis: 5_000 });
  const catalog = postgresKnowledgeMarketplace(pool, {
    grants: 'knowledge_publisher_grants', listings: 'knowledge_listings',
    publications: 'knowledge_publications', requests: 'knowledge_publication_requests',
  });
  return {
    'marketplace-catalog': knowledgeMarketplace(catalog, storage, collectionProjection.project),
    async ready() {
      await prepareCatalogSchema(pool);
      await requireR2Exports(pool);
    },
    async dispose() { await pool.end(); },
  };
});
