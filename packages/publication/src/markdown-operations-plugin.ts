import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import type { WorkspaceMarkdownExportPolicy, WorkspaceMarkdownOperations } from './workspace-markdown.ts';

export type WorkspaceMarkdownPolicy<Actor> = WorkspaceMarkdownExportPolicy<Actor, {
  exportId: string; asOf: string; documentCount: number; filename: string; sha256: string;
}> & { filenamePrefix: string };

declare module 'cordis' {
  interface Context { workspaceMarkdownPolicy: WorkspaceMarkdownPolicy<never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['workspaceMarkdownPolicy', 'publishingWorkflows', 'publishingDataAccess', 'publishingDatabase', 'publishingExportStorage'],
  operations: defineOperations<never>()((ctx): WorkspaceMarkdownOperations<never> => {
    const { workspaceMarkdownPolicy: policy, publishingWorkflows, publishingDataAccess, publishingDatabase, publishingExportStorage } = ctx;
    return { unavailable: policy.unavailable, ...publishingWorkflows.workspaceMarkdownExports(
      publishingDataAccess, publishingDatabase, publishingExportStorage.markdown, policy, policy.filenamePrefix) };
  }, {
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
