import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import type { WorkspaceMarkdownOperations } from './workspace-markdown.ts';

declare module 'cordis' {
  interface Context { workspaceMarkdownOperations: WorkspaceMarkdownOperations<never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['workspaceMarkdownOperations'],
  operations: defineOperations<never>()(ctx => ctx.workspaceMarkdownOperations, {
    createKnowledgeExport: exports => ({ body, header }, actor, channel) => {
      if (!actor) throw exports.unavailable();
      return exports.create(actor, (body as { documentIds?: string[] }).documentIds, String(header['Idempotency-Key']), channel);
    },
    getKnowledgeExport: exports => ({ path }, actor) => {
      if (!actor) throw exports.unavailable();
      return exports.read(actor, String(path.exportId));
    },
    downloadKnowledgeExport: exports => ({ path }, actor) => {
      if (!actor) throw exports.unavailable();
      return exports.download(actor, String(path.exportId));
    },
  }),
});
