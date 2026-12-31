import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { PublishingAgentProblem, type PublishingAgent } from '../../access/src/publishing-agent-access.ts';
import type {} from './collection-proposals.ts';

function enrolled(actor: PublishingAgent | null, channel: 'api' | 'mcp') {
  if (channel !== 'mcp' || actor?.kind !== 'agent') throw new PublishingAgentProblem('scope_required', 'An enrolled agent is required.');
  return actor;
}

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingCollectionProposals'],
  operations: defineOperations<PublishingAgent>()(ctx => ctx.publishingCollectionProposals, {
    findCollectionEditions: service => ({ path, query }, actor, channel) =>
      service.agentFind(enrolled(actor, channel), String(path.id), query),
    validateCollectionManifest: service => ({ path, body }, actor, channel) =>
      service.agentValidate(enrolled(actor, channel), String(path.id), (body as { proposal: unknown }).proposal),
    saveCollectionProposal: service => ({ path, body }, actor, channel) => {
      const input = body as { request: string; proposal: unknown };
      return service.agentSave(enrolled(actor, channel), String(path.id), input.request, input.proposal);
    },
  }),
});
