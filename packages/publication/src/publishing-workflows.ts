import { definePlugin } from '../../sdk/src/sdk.ts';
import { workspaceCurrentXml, publicCurrentXml } from '../../knowledge/src/xml/export-workflow.ts';
import { historicalWorkspaceBackups } from '../../knowledge/src/xml/historical-workflow.ts';
import { recordPublication } from './record-publication.ts';
import { workspaceMarkdownExports } from './workspace-markdown.ts';

const publishingWorkflows = { recordPublication, workspaceMarkdownExports, workspaceCurrentXml, publicCurrentXml, historicalWorkspaceBackups };
type PublishingWorkflows = typeof publishingWorkflows;

declare module 'cordis' {
  interface Context { publishingWorkflows: PublishingWorkflows }
}

export default definePlugin({
  provides: ['publishingWorkflows'],
  apply(ctx) { ctx.provide('publishingWorkflows', publishingWorkflows); },
});
