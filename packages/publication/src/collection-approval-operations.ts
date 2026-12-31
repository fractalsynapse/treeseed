import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { PublishingAgentProblem, type PublishingAgent } from '../../access/src/publishing-agent-access.ts';
import type {} from './collection-approvals.ts';

function enrolled(actor: PublishingAgent | null, channel: 'api' | 'mcp') {
  if (channel !== 'mcp' || actor?.kind !== 'agent') throw new PublishingAgentProblem('scope_required', 'An enrolled agent is required.');
  return actor;
}

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingCollectionApprovals'],
  operations: defineOperations<PublishingAgent>()(ctx => ctx.publishingCollectionApprovals, {
    stageReleasePreview: service => ({ path, body }, actor, channel) => {
      const input = body as { revision: number; request: string };
      return service.stage(enrolled(actor, channel), String(path.id), input.revision, input.request);
    },
    requestReleaseApproval: service => ({ path, body }, actor, channel) =>
      service.request(enrolled(actor, channel), String(path.id), String(path.review), (body as { digest: string }).digest),
    getApprovalStatus: service => ({ path }, actor, channel) =>
      service.status(enrolled(actor, channel), String(path.id), String(path.review)),
    publishApprovedRelease: service => ({ path, body }, actor, channel) =>
      service.publish(enrolled(actor, channel), String(path.id), String(path.review), (body as { digest: string }).digest),
    verifyPublishedArtifacts: service => ({ path }, actor, channel) =>
      service.verify(enrolled(actor, channel), String(path.id), String(path.review)),
  }),
});
