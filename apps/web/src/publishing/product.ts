import { invokeMountedBrowserOperation } from '../../../../packages/runtime/src/application.ts';
import { publishingOrigin } from '../../../../packages/runtime/src/config.ts';
import { definePlugin, defineOperations, type NativeHandler, type NativeRoute, type TransportPolicy } from '../../../../packages/sdk/src/sdk.ts';
import { PublishingError } from '../../../../packages/publication/src/collections.ts';
import { publishingBrowser } from './browser.ts';

type Browser = ReturnType<typeof publishingBrowser>;
const browsers = new WeakMap<object, Promise<Browser>>();

const nativeRoutes: NativeRoute[] = [
    {id: 'publishing-notice-preferences', method: 'PUT', path: '/work/account/notice-preferences'},
    {id: 'publishing-brand-settings', method: 'GET', path: '/work/branding/settings'},
    {id: 'publishing-brand-save', method: 'PUT', path: '/work/branding/settings/{asset}'},
    {id: 'publishing-brand-remove', method: 'DELETE', path: '/work/branding/settings/{asset}'},
    {id: 'publishing-brand-image', method: 'GET', path: '/branding/{asset}/{digest}'},
    {id: 'publishing-account-read', method: 'GET', path: '/work/account/settings'},
    {id: 'publishing-account-write', method: 'PATCH', path: '/work/account/settings'},
    {id: 'publishing-account-reauthenticate', method: 'POST', path: '/work/account/verify'},
    {id: 'publishing-account-verify-provider', method: 'GET', path: '/work/account/verify'},
    {id: 'publishing-account-email', method: 'POST', path: '/work/account/email'},
    {id: 'publishing-account-confirm-email', method: 'POST', path: '/work/account/email/{changeId}'},
    {id: 'downloadReleaseXml', method: 'GET', path: '/read/{slug}/{release}/download.xml'},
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
    {id: 'transfer-preview', pattern: '/work/transfers/[exportId]/preview', entrypoint: './../pages/publishing-transfer-preview.astro'},
    {id: 'publishing-transfers', pattern: '/work/transfers', entrypoint: './../pages/publishing-transfers.astro'},
    {id: 'notices', pattern: '/work/account/notices', entrypoint: './../pages/publishing-notices.astro'},
    {id: 'account', pattern: '/work/account', entrypoint: './../pages/publishing-account.astro'},
    {id: 'branding', pattern: '/work/branding', entrypoint: './../pages/publishing-branding.astro'},
    {id: 'search', pattern: '/work/search', entrypoint: './../pages/publishing-search.astro'},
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
  inject: ['publishingWorkingGroups','publishingBooks','publishingCollections','publishingIdentity','publishingPresentation','publishingTransfers','publishingAccounts','publishingBranding','publishingSearch','publishingNotices'],
  apply(ctx) {
    const origin = publishingOrigin();
    browsers.set(ctx, ctx.publishingIdentity(origin).then(identity =>
      publishingBrowser(origin, identity, {
        groups: ctx.publishingWorkingGroups, books: ctx.publishingBooks, collections: ctx.publishingCollections, transfers: ctx.publishingTransfers, accounts: ctx.publishingAccounts, branding: ctx.publishingBranding, search: ctx.publishingSearch, notices: ctx.publishingNotices,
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
      publishingAccountPage: (await browser).accountPage,
      publishingBrandPage: (await browser).brandPage,
      publishingBrandProfile: (await browser).brandProfile,
      publishingTransferPreview: (await browser).transferPreview,
    });
  },
  nativeHandlers(ctx) {
    const browser = browsers.get(ctx)!;
    return Object.fromEntries(nativeRoutes.map(({ id }) => {
      const handle: NativeHandler = id === 'downloadRelease' || id === 'downloadReleaseXml'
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
    ...Object.fromEntries(['library', 'publishingSearch', 'publishingNotices', 'markPublishingNoticeRead', 'downloadRelease', 'downloadReleaseXml', 'publishingTransfers', 'submitPublishingTransfer', 'exactRelease', 'currentRelease', 'workspace',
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
