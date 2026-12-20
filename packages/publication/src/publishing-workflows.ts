import { definePlugin } from '../../sdk/src/sdk.ts';
import { workspaceCurrentXml, publicCurrentXml } from '../../knowledge/src/xml/export-workflow.ts';
import { historicalWorkspaceBackups } from '../../knowledge/src/xml/historical-workflow.ts';
import { workspaceTemplates } from '../../knowledge/src/xml/template-workflow.ts';
import { recordPublication } from './record-publication.ts';
import { workspaceDocumentReader } from '../../knowledge/src/document-operation-policy.ts';
import { workspaceXmlImports } from '../../knowledge/src/xml/import-workflow.ts';
import { workspaceMarkdownExports } from './workspace-markdown.ts';

const publishingWorkflows = { workspaceDocumentReader, workspaceXmlImports, recordPublication, workspaceMarkdownExports, workspaceCurrentXml, publicCurrentXml, historicalWorkspaceBackups, workspaceTemplates };
type PublishingWorkflows = typeof publishingWorkflows;

declare module 'cordis' {
  interface Context { publishingWorkflows: PublishingWorkflows }
}

export default definePlugin({
  provides: ['publishingWorkflows'],
  apply(ctx) { ctx.provide('publishingWorkflows', publishingWorkflows); },
});
