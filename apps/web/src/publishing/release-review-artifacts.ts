import type { Context } from 'cordis';
import { parse } from 'hono/utils/cookie';
import { definePlugin, type NativeHandler, type NativeRoute } from '../../../../packages/sdk/src/sdk.ts';
import { publishingOrigin } from '../../../../packages/runtime/src/config.ts';
import { PublishingError } from '../../../../packages/runtime/src/record-input.ts';
import { KnowledgeFileError } from '../../../../packages/knowledge/src/xml/read.ts';
import { markdownHeaders } from '../../../../packages/knowledge/src/editions.ts';
import { collectionReleaseXml, verifyReleaseMedia } from '../../../../packages/publication/src/collection-public-projection.ts';
import type {} from '../../../../packages/publication/src/collection-approvals.ts';
import { xmlResponse } from './transfers.ts';
import { fileResponse } from './evidence-feature.ts';

const native: NativeRoute[] = [
  { id: 'publishing-review-file', method: 'GET', path: '/work/collections/{id}/reviews/{review}/{asset}', forOperation: 'publishingReleaseReview' },
  { id: 'publishing-change-file', method: 'GET', path: '/work/collections/{id}/changes/{review}/{asset}', forOperation: 'publishingReleaseChangeReview' },
  { id: 'publishing-change-media', method: 'GET', path: '/work/collections/{id}/changes/{review}/media/{revision}', forOperation: 'publishingReleaseChangeReview' },
  { id: 'publishing-review-media', method: 'GET', path: '/work/collections/{id}/reviews/{review}/media/{revision}', forOperation: 'publishingReleaseReview' },
];

function reviewAssets(ctx: Context) {
  const origin = publishingOrigin();
  let identity: ReturnType<Context['publishingIdentity']> | undefined;
  async function authorize(request: Request, id: string, review: string, change: boolean) {
    identity ??= ctx.publishingIdentity(origin);
    const actor = await (await identity).actor(parse(request.headers.get('cookie') ?? '', 'treeseed_session').treeseed_session);
    if (!actor) throw new PublishingError(403, 'Sign in to open this release preview.');
    if (!change) return ctx.publishingCollectionApprovals.browserArtifact(actor, id, review);
    const service = ctx.get('publishingReleaseDispositions');
    if (!service) throw new PublishingError(404, 'Preview file unavailable.');
    return service.browserArtifact(actor, id, review);
  }

  const asset = (change: boolean): NativeHandler => async (request, params) => {
    const { entry, snapshot, reviewId } = await authorize(request, params.id!, params.review!, change);
    if (params.asset === 'download') return new Response(snapshot.markdown, { headers: markdownHeaders({ filename: entry.slug + '-' + reviewId + '.md' }) });
    if (params.asset !== 'download.xml') throw new PublishingError(404, 'Preview file unavailable.');
    const xml = collectionReleaseXml({ ...snapshot, id: reviewId, created_at: new Date(snapshot.artifactAt), withdrawn_at: null });
    return xmlResponse(xml.xml, reviewId, xml.sha256, xml.bytes);
  };
  const media = (change: boolean): NativeHandler => async (request, params) => {
    const { snapshot } = await authorize(request, params.id!, params.review!, change);
    const allowed = snapshot.media.find(file => file.revision === params.revision);
    const evidence = ctx.get('publishingEvidence');
    if (!allowed || !evidence) throw new PublishingError(404, 'Preview file unavailable.');
    const file = await verifyReleaseMedia(evidence, allowed);
    return fileResponse(request, file.data, file.bytes);
  };
  const protect = (handle: NativeHandler): NativeHandler => async (request, params) => {
    const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
    try {
      const response = await handle(request, params);
      if (response) for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
      return response;
    } catch (error) {
      if (error instanceof PublishingError || error instanceof KnowledgeFileError) return new Response(error.message, { headers, status: error.status });
      throw error;
    }
  };
  return {
    'publishing-review-file': protect(asset(false)), 'publishing-review-media': protect(media(false)),
    'publishing-change-file': protect(asset(true)), 'publishing-change-media': protect(media(true)),
  };
}

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingIdentity', 'publishingCollectionApprovals'],
  native,
  nativeHandlers: reviewAssets,
});
