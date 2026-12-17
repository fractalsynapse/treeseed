import { invokeMountedBrowserOperation } from '../../../../packages/runtime/src/application.ts';
import { publishingOrigin } from '../../../../packages/runtime/src/config.ts';
import { definePlugin, defineOperations, type NativeHandler, type NativeRoute, type TransportPolicy } from '../../../../packages/sdk/src/sdk.ts';
import { PublishingError } from '../../../../packages/publication/src/collections.ts';
import { publishingBrowser } from './browser.ts';

type Browser = ReturnType<typeof publishingBrowser>;
const browsers = new WeakMap<object, Promise<Browser>>();

const nativeRoutes: NativeRoute[] = [
    {id: 'downloadRelease', method: 'GET', path: '/read/{slug}/{release}/download'},
    {id: 'publishing-theme', path: '/theme.css', method: 'GET'},
    {id: 'publishing-font-geist', path: '/fonts/geist.woff2', method: 'GET'},
    {id: 'publishing-font-space-grotesk', path: '/fonts/space-grotesk.woff2', method: 'GET'},
    {id: 'publishing-sign-in', path: '/auth/sign-in', method: 'GET'},
    {id: 'publishing-auth-callback', path: '/auth/callback', method: 'GET'},
    {id: 'publishing-sign-out', path: '/auth/sign-out', method: 'POST'},
];

export default definePlugin({
  catalogs: {sitemap: './../../specs/sitemap.yaml', openapi: './../../../api/specs/openapi.yaml', mcp: './../../../mcp/specs/mcp.yaml'},
  routes: [
    {id: 'library', pattern: '/', entrypoint: './../pages/library.astro'},
    {id: 'exact-release', pattern: '/read/[slug]/[release]', entrypoint: './../pages/exact-release.astro'},
    {id: 'current-release', pattern: '/read/[slug]', entrypoint: './../pages/current-release.astro'},
    {id: 'workspace', pattern: '/work', entrypoint: './../pages/workspace.astro'},
    {id: 'publishing-group', pattern: '/work/groups/[group]', entrypoint: './../pages/publishing-group.astro'},
    {id: 'publishing-book', pattern: '/work/books/[book]', entrypoint: './../pages/publishing-book.astro'},
    {id: 'publishing-collection', pattern: '/work/collections/[id]', entrypoint: './../pages/publishing-collection.astro'},
    {id: 'create-publishing-group', pattern: '/work/groups', entrypoint: './../pages/create-publishing-group.astro'},
    {id: 'set-publishing-group-member', pattern: '/work/groups/[group]/members', entrypoint: './../pages/set-publishing-group-member.astro'},
    {id: 'save-publishing-edition', pattern: '/work/books', entrypoint: './../pages/save-publishing-edition.astro'},
    {id: 'create-publishing-collection', pattern: '/work/collections', entrypoint: './../pages/create-publishing-collection.astro'},
    {id: 'preview-publishing-collection', pattern: '/work/collections/[id]/preview', entrypoint: './../pages/preview-publishing-collection.astro'},
    {id: 'publish-publishing-collection', pattern: '/work/collections/[id]/publish', entrypoint: './../pages/publish-publishing-collection.astro'},
    {id: 'withdraw-publishing-collection', pattern: '/work/collections/[id]/withdraw', entrypoint: './../pages/withdraw-publishing-collection.astro'},
  ],
  native: nativeRoutes,
  inject: ['publishingWorkingGroups','publishingBooks','publishingCollections','publishingIdentity','publishingPresentation'],
  apply(ctx) {
    const origin = publishingOrigin();
    browsers.set(ctx, ctx.publishingIdentity(origin).then(identity =>
      publishingBrowser(origin, identity, {
        groups: ctx.publishingWorkingGroups, books: ctx.publishingBooks, collections: ctx.publishingCollections,
      }, ctx.publishingPresentation)));
  },
  transport(): TransportPolicy<never> {
    const origin = publishingOrigin();
    return {
      origin,
      host: process.env.HOST ?? '127.0.0.1',
      port: Number(process.env.PORT ?? (origin.port || (origin.protocol === 'https:' ? 443 : 80))),
      operations: { problem: (status, _code, message) => new PublishingError(status, message) },
      http: {
        prefix: '/', mount: '/api',
        notFound: { message: 'Release unavailable.' },
        problem: error => error instanceof PublishingError ? { status: error.status, body: { message: error.message } } : undefined,
      },
      mcp: {
        path: '/mcp', name: 'treeseed', version: '0.1.0', origin,
        problem: error => error instanceof PublishingError ? { message: error.message } : undefined,
      },
    };
  },
  requestContext(ctx) {
    const browser = browsers.get(ctx)!;
    return async () => ({
      publishingRequest: invokeMountedBrowserOperation,
      publishingAccountUrl: (await browser).accountUrl,
    });
  },
  nativeHandlers(ctx) {
    const browser = browsers.get(ctx)!;
    return Object.fromEntries(nativeRoutes.map(({ id }) => {
      const handle: NativeHandler = id === 'downloadRelease'
        ? (request, params) => invokeMountedBrowserOperation(id, request, { ...params })
        : async (request, params) => (await browser).native[id]!(request, params);
      return [id, handle];
    }));
  },
  operations: defineOperations<never>()(ctx => ({ ctx, browser: browsers.get(ctx)! }), {
    listPublishedCollections: ({ ctx }) => () => ctx.publishingCollections.publicLibrary(),
    getPublishedRelease: ({ ctx }) => async ({ path }) => {
      const { id, title, manifest, markdown } = await ctx.publishingCollections.publicRelease(String(path.slug), String(path.release));
      return { id, title, manifest, markdown };
    },
    ...Object.fromEntries(['library', 'downloadRelease', 'exactRelease', 'currentRelease', 'workspace',
      'createPublishingGroup', 'setPublishingGroupMember', 'publishingGroup', 'savePublishingEdition', 'publishingBook',
      'createPublishingCollection', 'publishingCollection', 'previewPublishingCollection', 'publishPublishingCollection',
      'withdrawPublishingCollection'].map(id => [id, ({ browser }: { browser: Promise<Browser> }) =>
      async (input: { browserRequest?: Request; path: Record<string, unknown> }) => {
        if (!input.browserRequest) throw new PublishingError(404, 'Unavailable.');
        const params = Object.fromEntries(Object.entries(input.path).map(([key, value]) => [key, String(value)]));
        return (await browser).operations[id]!(input.browserRequest, params);
      },
    ])),
  }),
});
