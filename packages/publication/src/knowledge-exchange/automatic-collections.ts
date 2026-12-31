import { definePlugin } from '../../../sdk/src/sdk.ts';
import { standaloneWorkspaceId } from '../../../workspace/src/working-groups.ts';
import type {} from '../../../knowledge/src/treedx-content-storage.ts';
import { collectionReleaseXml, publishingCollections, type CollectionDelivery } from '../collections.ts';
import { collectionKnowledgeOffer } from './default-policy.ts';
import { knowledgeDeployment } from './deployment.ts';
import { knowledgePublicationQueue } from './exchange.ts';

export default definePlugin({
  provides: ['publishingCollections'],
  inject: ['publishingDatabase', 'publishingPolicy', 'publishingReleaseService', 'publishingWorkingGroups',
    'publishingBooks', 'workspacePublicRecords', 'treeDxContentStorage'],
  apply(ctx) {
    const config = knowledgeDeployment();
    let deliver: CollectionDelivery | undefined;
    if (config?.publisher) {
      const { sourceInstallationId, reuseTerms, outboundRepository } = config.publisher;
      const queue = knowledgePublicationQueue(ctx.treeDxContentStorage, { origin: config.origin, outboundRepository }, standaloneWorkspaceId);
      deliver = async (db, source, release) => {
        const artifact = collectionReleaseXml(release);
        const offer = collectionKnowledgeOffer(sourceInstallationId, source.id, source.slug, release, artifact,
          { summary: release.title, reuseTerms });
        const locator = await queue.stage(offer, Buffer.from(artifact.xml));
        await queue.enqueue(db, offer, locator);
      };
    }
    ctx.provide('publishingCollections', publishingCollections(ctx.publishingDatabase, ctx.publishingPolicy,
      ctx.publishingReleaseService, ctx.publishingWorkingGroups, ctx.publishingBooks, ctx.workspacePublicRecords, deliver,
      async (db, source, release) => { await ctx.get('publishingNotices')?.queueBookUpdates(db, source, release); }));
  },
});
