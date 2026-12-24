import { defineRuntimeIntegration } from '@platfolio/plugin-sdk/runtime-integration';
import { Pool } from 'pg';
import { TreeDxClient } from '@treeseed/treedx';
import type { KnowledgeMarketplaceBinding } from './catalog.ts';
import { initialCatalogMigration } from './migrations.ts';
import { postgresKnowledgeMarketplace } from './postgres.ts';
import { knowledgeMarketplace } from './marketplace.ts';
import { treeDxKnowledgeStorage } from './treedx.ts';
import { readEditionImport } from '../../../packages/knowledge/src/xml/edition-import.ts';
import { KnowledgeFileError, readKnowledgeFile } from '../../../packages/knowledge/src/xml/read.ts';
import { publishingXmlFormat } from '../../../packages/knowledge/src/xml/transfer-format.ts';

const publicCollectionSource = 'TreeSeed public collection';
const invalid = (reason: string) => ({ ok: false as const, reason });

export const collectionProjection: KnowledgeMarketplaceBinding = {
  async project({ title, descriptor }, artifact) {
    if (descriptor.format !== 'treeseed-collection-xml/1' || artifact.byteLength !== descriptor.bytes) {
      return invalid('The XML format or length does not match the release descriptor.');
    }
    try {
      const file = await readKnowledgeFile(new Blob([Uint8Array.from(artifact)]).stream(), publishingXmlFormat, ['current_edition']);
      if (file.sha256 !== descriptor.sha256 || file.snapshotId !== descriptor.sourceReleaseId || file.source !== publicCollectionSource) {
        return invalid('The XML checksum or source release does not match the release descriptor.');
      }
      const { editions, collections } = readEditionImport(file);
      const collection = collections[0];
      const record = file.records.find(part => part.props.kind === 'collection');
      if (collections.length !== 1 || record?.props.id !== file.snapshotId || collection?.title !== title ||
        editions.length !== collection.pins.length || editions.length !== descriptor.editions.length) {
        return invalid('The XML must contain exactly the stated public collection and its edition pins.');
      }
      const byId = new Map(editions.map(edition => [edition.id, edition]));
      const ordered = collection.pins.map(id => byId.get(id)!);
      if (!ordered.every((edition, index) => {
        const expected = descriptor.editions[index];
        return expected?.editionId === edition.id && expected.bookId === edition.book_id &&
          expected.number === edition.number && expected.title === edition.title;
      })) return invalid('The XML editions do not match the release descriptor in collection order.');

      return { ok: true, editions: ordered.map(edition => ({ editionId: edition.id, markdown: edition.markdown })) };
    } catch (error) {
      if (error instanceof KnowledgeFileError) return invalid(error.message);
      throw error;
    }
  },
};

export default defineRuntimeIntegration(context => {
  if (!context) throw new Error('TreeSeed Knowledge requires catalog settings from Platfolio.');
  const { installationId, settings } = context;
  const connectionString = settings['database-url'];
  const origin = settings['treedx-origin'];
  const token = settings['treedx-token'];
  if (!connectionString || !origin || !token) throw new Error('Configure the dedicated Knowledge database and TreeDX grant.');
  const treeDx = new URL(origin);
  if (treeDx.href !== treeDx.origin + '/' || !['http:', 'https:'].includes(treeDx.protocol)) throw new Error('Use an exact TreeDX origin.');
  const pool = new Pool({ connectionString, max: 4, connectionTimeoutMillis: 5_000 });
  const catalog = postgresKnowledgeMarketplace(pool, {
    grants: 'knowledge_publisher_grants', listings: 'knowledge_listings',
    publications: 'knowledge_publications', requests: 'knowledge_publication_requests',
  });
  const storage = treeDxKnowledgeStorage(new TreeDxClient({ baseUrl: treeDx.origin, token }), installationId);
  return {
    'marketplace-catalog': knowledgeMarketplace(catalog, storage, collectionProjection.project),
    async ready() {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(83002, 1)');
        await client.query(initialCatalogMigration);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    async dispose() { await pool.end(); },
  };
});
