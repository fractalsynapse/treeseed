import type { Context } from 'cordis';
import { definePlugin, type NativeRoute } from '../../../../packages/sdk/src/sdk.ts';
import { publishingNativeHandlers, publishingPageOperations } from './browser-plugin.ts';

const native: NativeRoute[] = [
  {id: 'publishing-brand-settings', method: 'GET', path: '/work/branding/settings', forPage: 'branding' },
  {id: 'publishing-brand-save', method: 'PUT', path: '/work/branding/settings/{asset}', forPage: 'branding' },
  {id: 'publishing-brand-remove', method: 'DELETE', path: '/work/branding/settings/{asset}', forPage: 'branding' },
  {id: 'publishing-brand-image', method: 'GET', path: '/branding/{asset}/{digest}', forOperation: 'getPublishedRelease' },
];
const brandingAdapter = (ctx: Context) => ({ branding: ctx.publishingBranding, homepage: ctx.publishingHomepageCollections });

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingBrowser', 'publishingBranding', 'publishingHomepageCollections'],
  routes: [
    {id: 'branding', pattern: '/work/branding', entrypoint: './../pages/publishing-branding.astro'},
  ],
  operations: publishingPageOperations(['saveHomepageCollections'], brandingAdapter),
  native,
  nativeHandlers: publishingNativeHandlers(native, brandingAdapter),
  requestContext(ctx) {
    const browser = ctx.publishingBrowser(brandingAdapter(ctx));
    return async () => ({
      publishingBrandPage: (await browser()).brandPage,
      publishingHomepageSettings: (await browser()).homepageSettings,
    });
  },
});
