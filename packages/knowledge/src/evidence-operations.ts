import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { PublishingAgentProblem, type PublishingAgent } from '../../access/src/publishing-agent-access.ts';
import type {} from './publishing-evidence.ts';
import type {} from './publishing-drafts.ts';
import { invalidEvidence, type EvidenceFields } from './evidence-input.ts';

function enrolled(actor: PublishingAgent | null, channel: 'api' | 'mcp') {
  if (channel !== 'mcp' || actor?.kind !== 'agent') throw new PublishingAgentProblem('scope_required', 'An enrolled agent is required.');
  return actor;
}

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingEvidence', 'publishingDrafts'],
  operations: defineOperations<PublishingAgent>()(ctx => ({ evidence: ctx.publishingEvidence, drafts: ctx.publishingDrafts }), {
    getDraftEvidence: ({ evidence, drafts }) => ({ path, query }, actor, channel) => drafts.withEvidence(
      enrolled(actor, channel), String(path.draft), false, (db, row) => evidence.libraryIn(
        db, row.group_id, query.kind === 'file' ? 'file' : 'passage', query)),
    saveDraftEvidence: ({ evidence, drafts }) => ({ path, body }, actor, channel) => {
      const input = (body as { entry: EvidenceFields }).entry;
      return drafts.withEvidence(enrolled(actor, channel), String(path.draft), true, (db, row) => {
        if (!['source', 'passage', 'file'].includes(String(input.type))) throw invalidEvidence();
        const bytes = input.type === 'file' && typeof input.base64 === 'string' ? Buffer.from(input.base64, 'base64') : undefined;
        if (bytes && (bytes.length > 2 * 1024 * 1024 || bytes.toString('base64') !== input.base64)) {
          throw invalidEvidence('Send a valid base64 file of up to 2 MiB.');
        }
        return evidence.saveIn(db, row.group_id, input, bytes);
      });
    },
    changeDraftSectionEvidence: ({ drafts }) => ({ path, body }, actor, channel) =>
      drafts.changeEvidence(enrolled(actor, channel), String(path.draft), body as EvidenceFields),
  }),
});
