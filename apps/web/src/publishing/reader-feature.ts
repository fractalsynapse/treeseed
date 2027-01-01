import { definePlugin, type NativeRoute } from '../../../../packages/sdk/src/sdk.ts';
import { publishingPageOperations, publishingNativeHandlers } from './browser-plugin.ts';

const native: NativeRoute[] = [
  {id: 'downloadReleaseXml', method: 'GET', path: '/read/{slug}/{release}/download.xml', forOperation: 'downloadReleaseXml' },
  {id: 'downloadRelease', method: 'GET', path: '/read/{slug}/{release}/download', forOperation: 'downloadRelease' },
  {id: 'publishing-theme', path: '/theme.css', method: 'GET', forOperation: 'getPublishedRelease' },
  {id: 'publishing-font-geist', path: '/fonts/geist.woff2', method: 'GET', forOperation: 'getPublishedRelease' },
  {id: 'publishing-font-space-grotesk', path: '/fonts/space-grotesk.woff2', method: 'GET', forOperation: 'getPublishedRelease' },
];

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingBrowser', 'publishingSearch'],
  routes: [
    {id: 'library', pattern: '/', entrypoint: './../pages/library.astro'},
    {id: 'exact-release', pattern: '/read/[slug]/[release]', entrypoint: './../pages/exact-release.astro'},
    {id: 'current-release', pattern: '/read/[slug]', entrypoint: './../pages/current-release.astro'},
  ],
  operations: publishingPageOperations(['library', 'exactRelease', 'currentRelease', 'downloadRelease', 'downloadReleaseXml'],
    ctx => ({ search: ctx.publishingSearch, references: ctx.get('publishingResearchReferences'),
      homepage: ctx.get('publishingHomepageCollections'), dispositions: ctx.get('publishingReleaseDispositions'), evidence: ctx.get('publishingEvidence') })),
  native,
  nativeHandlers: publishingNativeHandlers(native),
});
