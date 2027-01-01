import type { Context } from 'cordis';
import { invokeMountedBrowserOperation } from '../../../../packages/runtime/src/application.ts';
import { publishingOrigin } from '../../../../packages/runtime/src/config.ts';
import { definePlugin, defineOperations, type NativeHandler, type NativeRoute } from '../../../../packages/sdk/src/sdk.ts';
import { PublishingError } from '../../../../packages/runtime/src/record-input.ts';
import { publishingBrowser, type BrowserAdapters } from './browser.ts';

type Browser = ReturnType<typeof publishingBrowser>;
type OpenBrowser = () => Promise<Browser>;
type BrowserScope = (ctx: Context) => Partial<BrowserAdapters>;

declare module 'cordis' {
  interface Context {
    publishingBrowser: (adapters?: Partial<BrowserAdapters>) => OpenBrowser;
  }
}

export default definePlugin({
  provides: ['publishingBrowser'],
  inject: ['publishingWorkingGroups','publishingBooks','publishingCollections','publishingIdentity','publishingPresentation'],
  apply(ctx) {
    let identity: ReturnType<Context['publishingIdentity']> | undefined;
    async function open(adapters: Partial<BrowserAdapters>) {
      const origin = publishingOrigin();
      identity ??= ctx.publishingIdentity(origin);
      return publishingBrowser(origin, await identity, {
        groups: ctx.publishingWorkingGroups, books: ctx.publishingBooks, collections: ctx.publishingCollections,
      }, ctx.publishingPresentation, adapters);
    }
    ctx.provide('publishingBrowser', (adapters = {}) => {
      let browser: Promise<Browser> | undefined;
      return () => browser ??= open(adapters);
    });
  },
  requestContext(ctx) {
    return async () => ({ publishingRequest: invokeMountedBrowserOperation,
      publishingResearchPage: ctx.treeseedProfile.routes.some(route => route.id === 'saved-references') });
  },
});

export function publishingPageOperations(ids: string[], scope?: BrowserScope) {
  return defineOperations<never>()(ctx => ctx.publishingBrowser(scope?.(ctx)), Object.fromEntries(ids.map(id => [id,
    (browser: OpenBrowser) => async (input: { browserRequest?: Request; path: Record<string, unknown> }) => {
      if (!input.browserRequest) throw new PublishingError(404, 'Unavailable.');
      const params = Object.fromEntries(Object.entries(input.path).map(([key, value]) => [key, String(value)]));
      return (await browser()).operations[id]!(input.browserRequest, params);
    },
  ])));
}

export function publishingNativeHandlers(routes: NativeRoute[], scope?: BrowserScope) {
  return (ctx: Context) => {
    const browser = ctx.publishingBrowser(scope?.(ctx));
    return Object.fromEntries(routes.map(({ id }): [string, NativeHandler] => [
      id,
      id === 'downloadRelease' || id === 'downloadReleaseXml'
        ? (request, params) => invokeMountedBrowserOperation(id, request, { ...params })
        : async (request, params) => (await browser()).native[id]!(request, params),
    ]));
  };
}
