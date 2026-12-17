import { invokeMountedBrowserOperation } from '../../../../packages/runtime/src/application.ts';
import { publishingOrigin } from '../../../../packages/runtime/src/config.ts';
import { definePlugin, type NativeHandler, type TransportPolicy } from '../../../../packages/sdk/src/sdk.ts';
import { PublishingError } from '../../../../packages/publication/src/collections.ts';
import { publishingBrowser } from './browser.ts';

type Browser = ReturnType<typeof publishingBrowser>;
const browsers = new WeakMap<object, Promise<Browser>>();

export default definePlugin({
  mount(ctx) {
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
  native(ctx) {
    const browser = browsers.get(ctx)!;
    return Object.fromEntries(['publishing-theme', 'publishing-font-geist', 'publishing-font-space-grotesk',
      'publishing-sign-in', 'publishing-auth-callback', 'publishing-sign-out', 'downloadRelease'].map(id => {
      const handle: NativeHandler = id === 'downloadRelease'
        ? (request, params) => invokeMountedBrowserOperation(id, request, { ...params })
        : async (request, params) => (await browser).native[id]!(request, params);
      return [id, handle];
    }));
  },
  operations(ctx) {
    const browser = browsers.get(ctx)!;
    return {
      listPublishedCollections: () => ctx.publishingCollections.publicLibrary(),
      async getPublishedRelease({ path }) {
        const { id, title, manifest, markdown } = await ctx.publishingCollections.publicRelease(String(path.slug), String(path.release));
        return { id, title, manifest, markdown };
      },
      ...Object.fromEntries(['library', 'downloadRelease', 'exactRelease', 'currentRelease', 'workspace',
        'createPublishingGroup', 'setPublishingGroupMember', 'publishingGroup', 'savePublishingEdition', 'publishingBook',
        'createPublishingCollection', 'publishingCollection', 'previewPublishingCollection', 'publishPublishingCollection',
        'withdrawPublishingCollection'].map(id => [id, async (input: { browserRequest?: Request; path: Record<string, unknown> }) => {
        if (!input.browserRequest) throw new PublishingError(404, 'Unavailable.');
        const params = Object.fromEntries(Object.entries(input.path).map(([key, value]) => [key, String(value)]));
        return (await browser).operations[id]!(input.browserRequest, params);
      }])),
    };
  },
});
