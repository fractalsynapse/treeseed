import { definePlugin } from '../../../../packages/sdk/src/sdk.ts';
import { publishingPageOperations } from './browser-plugin.ts';

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingBrowser', 'publishingSearch'],
  routes: [
    {id: 'saved-references', pattern: '/work/research', entrypoint: './../pages/publishing-research.astro'},
    {id: 'search', fallback: true, forOperation: 'publishingSearch', pattern: '/work/search', entrypoint: './../pages/publishing-search.astro'},
  ],
  operations: publishingPageOperations(['publishingSearch', 'publishingSavedReferences', 'changePublishingSavedReference'],
    ctx => ({ search: ctx.publishingSearch, references: ctx.get('publishingResearchReferences') })),
});
