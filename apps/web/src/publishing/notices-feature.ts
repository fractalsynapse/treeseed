import type { Context } from 'cordis';
import { definePlugin, type NativeRoute } from '../../../../packages/sdk/src/sdk.ts';
import { publishingPageOperations, publishingNativeHandlers } from './browser-plugin.ts';

const native: NativeRoute[] = [
  {id: 'publishing-notice-preferences', method: 'PUT', path: '/work/account/notice-preferences', forPage: 'notices' },
  {id: 'publishing-notification-list', method: 'GET', path: '/work/account/notification-rules', forPage: 'notices' },
  {id: 'publishing-notification-create', method: 'POST', path: '/work/account/notification-rules', forPage: 'notices' },
  {id: 'publishing-notification-update', method: 'PUT', path: '/work/account/notification-rules/{rule}', forPage: 'notices' },
  {id: 'publishing-notification-delete', method: 'DELETE', path: '/work/account/notification-rules/{rule}', forPage: 'notices' },
];
const noticeAdapter = (ctx: Context) => ({ notices: ctx.publishingNotices, editorial: ctx.get('publishingEditorial') });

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
