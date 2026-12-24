import { definePlugin } from '../../../sdk/src/sdk.ts';
import { publishingOrigin } from '../../../runtime/src/config.ts';
import { PublishingError } from '../../../runtime/src/record-input.ts';
import { standaloneWorkspaceId } from '../../../workspace/src/working-groups.ts';
import { knowledgeFileLimits, readKnowledgeFile } from '../../../knowledge/src/xml/read.ts';
import { publishingXmlFormat } from '../../../knowledge/src/xml/transfer-format.ts';
import type { Actor } from '../../../access/src/publishing-identity.ts';
import type {} from '../collections.ts';
import type {} from '../publishing-transfers.ts';
import type {} from './plugin.ts';
import type { KnowledgeExchangePolicy } from './exchange.ts';

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  inject: ['publishingCollections', 'publishingWorkingGroups', 'publishingTransfers'],
  provides: ['knowledgeExchangePolicy'],
  configSchema: {
    type: 'object',
    properties: { sourceInstallationId: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._~-]{0,159}$' } },
    required: ['sourceInstallationId'],
    additionalProperties: false,
  },
  apply(ctx, config) {
    const { sourceInstallationId } = config as { sourceInstallationId: string };
    const collections = ctx.publishingCollections;
    const transfers = ctx.publishingTransfers;
    const policy: KnowledgeExchangePolicy<Actor> = {
      workspaceId: standaloneWorkspaceId,
      actorId: actor => actor.id,
      async requireGroup(db, actor, group, role) {
        await ctx.publishingWorkingGroups.requireRole(db, actor, group, role);
      },
      async authorizePublication(db, actor, id) {
        await collections.collection(actor, id, 'publisher', db);
      },
      async source(db, actor, collectionId, releaseId, { summary, reuseTerms }) {
        const { artifact, release, slug } = await collections.exportCollectionForExchange(actor, collectionId, releaseId, db);
        const origin = publishingOrigin();
        if (origin.protocol !== 'https:') throw new PublishingError(400, 'Knowledge publishing requires a public HTTPS TreeSeed origin.');
        const citation = new URL('/read/' + encodeURIComponent(slug) + '/' + encodeURIComponent(release.id), origin).href;
        return { offer: {
          title: release.title,
          summary,
          descriptor: {
            sourceInstallationId, sourceCollectionId: collectionId, sourceReleaseId: release.id, citation, reuseTerms,
            format: 'treeseed-collection-xml/1', sha256: artifact.sha256, bytes: artifact.bytes,
            editions: release.manifest.map(edition => ({ editionId: edition.id, bookId: edition.book_id,
              number: edition.number, title: edition.title, citation })),
          },
        }, xml: Buffer.from(artifact.xml) };
      },
      withdrawSource: (actor, collectionId, releaseId, enqueue) => collections.withdrawWith(actor, collectionId, releaseId, enqueue),
      async importReviewed(actor, group, marketplaceOrigin, release, xml, key, retain) {
        if (xml.byteLength > knowledgeFileLimits.document) throw new PublishingError(400, 'The Knowledge export exceeds the XML review limit.');
        const file = new File([Uint8Array.from(xml)], 'collection.xml', { type: 'application/xml' });
        const exact = await readKnowledgeFile(file.stream(), publishingXmlFormat, ['current_edition']);
        if (exact.snapshotId !== release.descriptor.sourceReleaseId || exact.sha256 !== release.descriptor.sha256) {
          throw new PublishingError(409, 'The XML no longer matches the reviewed Knowledge release.');
        }
        // Reuse the entry point and commit transaction for editable XML imports.
        const review = await transfers.review(actor, file, group, '', 'knowledge-' + key);
        await transfers.confirmExchangeImport(actor, review, exact.sha256, {
          marketplaceOrigin: new URL(marketplaceOrigin).origin, listingId: release.listingId, releaseId: release.id,
          checksum: exact.sha256, citation: release.descriptor.citation,
        }, retain);
      },
    };
    ctx.provide('knowledgeExchangePolicy', policy);
  },
});
