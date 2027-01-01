import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { PublishingAgentProblem, type PublishingAgent } from '../../access/src/publishing-agent-access.ts';
import type { EditorialFindingInput } from './editorial-contract.ts';
import type {} from './publishing-editorial.ts';

function enrolled(actor: PublishingAgent | null, channel: 'api' | 'mcp') {
  if (channel !== 'mcp' || actor?.kind !== 'agent') throw new PublishingAgentProblem('scope_required', 'An enrolled agent is required.');
  return actor;
}

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingEditorial'],
  operations: defineOperations<PublishingAgent>()(ctx => ctx.publishingEditorial, {
    getEditorialReview: service => ({ path }, actor, channel) => service.agentReview(enrolled(actor, channel), {
      book: String(path.book), edition: String(path.edition),
    }),
    recordEditorialFindings: service => ({ path, body }, actor, channel) => {
      const input = body as { request: string; findings: EditorialFindingInput[] };
      return service.agentFindings(enrolled(actor, channel), { book: String(path.book), edition: String(path.edition) }, input.request, input.findings);
    },
  }),
});
