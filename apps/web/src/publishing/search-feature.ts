import { definePlugin } from '../../../../packages/sdk/src/sdk.ts';
import { publishingPageOperations } from './browser-plugin.ts';

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingBrowser', 'publishingSearch'],
  routes: [
    {id: 'search', fallback: true, forOperation: 'publishingSearch', pattern: '/work/search', entrypoint: './../pages/publishing-search.astro'},
  ],
  operations: publishingPageOperations(['publishingSearch'], ctx => ({ search: ctx.publishingSearch })),
});
