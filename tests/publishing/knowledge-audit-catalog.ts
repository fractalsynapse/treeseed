import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { definePlugin } from '../../packages/sdk/src/sdk.js';
import { collectionReleaseXml } from '../../packages/publication/src/collections.js';
import type {} from '../../packages/knowledge/src/treedx-content-storage.js';
import type {} from '../../packages/runtime/src/runtime.js';

const created = new Date('2026-07-28T12:00:00.000Z');
const listingId = 'regional-field-guides';
const releaseId = 'coastal-trail-release';
const sourceReleaseId = 'fe6b6e31-7189-4eb1-8503-bbe527c1c32c';
const sourceEditionId = 'c6030fb5-e887-42db-aa70-f3d4e291c2d8';
const sourceBookId = '88b47502-28b6-46fe-90dc-4cb2067496cb';
const citation = 'https://field-guides.example.org/read/coastal-trails/' + sourceReleaseId;
const title = 'Coastal trail field guide';
const markdown = '# Coastal trail field guide\n\nThe coastal trail opens at dawn. Use the marked path past the dunes.\n';
const xml = collectionReleaseXml({
  id: sourceReleaseId, title: 'Coastal trail guides', created_at: created, withdrawn_at: null, markdown,
  manifest: [{ id: sourceEditionId, book_id: sourceBookId, number: 1, title, markdown, related: null }],
});
const edition = { editionId: sourceEditionId, bookId: sourceBookId, number: 1, title, citation };
const release = { id: releaseId, listingId, publishedAt: created.toISOString(), descriptor: {
  sourceInstallationId: 'field-guides', sourceCollectionId: listingId, sourceReleaseId, citation,
  format: 'treeseed-collection-xml/1', sha256: xml.sha256, bytes: xml.bytes,
  reuseTerms: 'Copy into a working group with attribution to the coastal trail volunteers.',
  editions: [edition],
} };
const prefix = '/api/v2/marketplace/catalogs/treeseed/knowledge';
const exact = prefix + '/' + listingId + '/releases/' + releaseId;

export default definePlugin({
  provides: ['treeDxContentStorage'],
  async apply(ctx) {
    // The stock audit profile persists incoming editions in its own database and has no outbound jobs.
    const noOutbound = async () => { throw new Error('This catalog fixture only supplies incoming XML.'); };
    ctx.provide('treeDxContentStorage', { stage: noOutbound, read: noOutbound, verifyStaged: noOutbound });
    if (ctx.treeseedMode !== 'serve') return;
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      const withdrawn = existsSync('/knowledge-audit/withdrawn');
      if (url.pathname === prefix + '/search') {
        const query = url.searchParams.get('q')?.toLowerCase() ?? '';
        const reference = url.searchParams.get('releaseId');
        const items = !withdrawn && (!reference || reference === releaseId) && markdown.toLowerCase().includes(query)
          ? [{ listingId, releaseId, edition, snippet: 'The coastal trail opens at dawn.' }] : [];
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ items }));
      } else if (!withdrawn && url.pathname === exact) {
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(release));
      } else if (!withdrawn && url.pathname === exact + '/artifact') {
        response.writeHead(200, { 'Content-Type': 'application/xml' }).end(xml.xml);
      } else {
        response.writeHead(404).end();
      }
    });
    await new Promise<void>((ready, failed) => {
      server.once('error', failed);
      server.listen(48173, '127.0.0.1', ready);
    });
    ctx.effect(() => () => { server.close(); });
  },
});
