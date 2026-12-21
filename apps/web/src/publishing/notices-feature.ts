import type { Context } from 'cordis';
import { definePlugin, type NativeRoute } from '../../../../packages/sdk/src/sdk.ts';
import { publishingPageOperations, publishingNativeHandlers } from './browser-plugin.ts';

const native: NativeRoute[] = [
  {id: 'publishing-notice-preferences', method: 'PUT', path: '/work/account/notice-preferences', forPage: 'notices' },
];
const noticeAdapter = (ctx: Context) => ({ notices: ctx.publishingNotices });

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingBrowser', 'publishingNotices'],
  routes: [
    {id: 'notices', fallback: true, forOperation: 'publishingNotices', pattern: '/work/account/notices', entrypoint: './../pages/publishing-notices.astro'},
  ],
  operations: publishingPageOperations(['publishingNotices', 'markPublishingNoticeRead'], noticeAdapter),
  native,
  nativeHandlers: publishingNativeHandlers(native, noticeAdapter),
});
