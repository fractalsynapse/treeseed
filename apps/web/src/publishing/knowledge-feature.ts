import { definePlugin } from '../../../../packages/sdk/src/sdk.ts';
import type {} from '../../../../packages/publication/src/knowledge-exchange/plugin.ts';
import { publishingPageOperations } from './browser-plugin.ts';
import type { BrowserKnowledgeExchange } from './knowledge.ts';

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingBrowser', 'knowledgeExchange'],
  catalogFragments: {
    sitemap: '../../specs/knowledge-sitemap.yaml',
    openapi: '../../../api/specs/knowledge-openapi.yaml',
    mcp: '../../../mcp/specs/knowledge-mcp.yaml',
  },
  routes: [{ id: 'publishing-knowledge', entrypoint: '../pages/publishing-knowledge.astro' }],
  operations: publishingPageOperations(['publishingKnowledge', 'submitPublishingKnowledge'], ctx => ({
    knowledge: ctx.knowledgeExchange as BrowserKnowledgeExchange,
  })),
});
