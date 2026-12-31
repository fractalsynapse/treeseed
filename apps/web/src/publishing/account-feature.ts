import type { Context } from 'cordis';
import { definePlugin, type NativeRoute } from '../../../../packages/sdk/src/sdk.ts';
import { publishingNativeHandlers } from './browser-plugin.ts';

const native: NativeRoute[] = [
  {id: 'publishing-account-read', method: 'GET', path: '/work/account/settings', forPage: 'account' },
  {id: 'publishing-account-write', method: 'PATCH', path: '/work/account/settings', forPage: 'account' },
  {id: 'publishing-account-reauthenticate', method: 'POST', path: '/work/account/verify', forPage: 'account' },
  {id: 'publishing-account-verify-provider', method: 'GET', path: '/work/account/verify', forPage: 'account' },
  {id: 'publishing-account-email', method: 'POST', path: '/work/account/email', forPage: 'account' },
  {id: 'publishing-account-confirm-email', method: 'POST', path: '/work/account/email/{changeId}', forPage: 'account' },
  {id: 'publishing-account-list-emails', method: 'GET', path: '/work/account/emails', forPage: 'account' },
  {id: 'publishing-account-manage-email', method: 'PATCH', path: '/work/account/emails', forPage: 'account' },
];
const accountAdapters = (ctx: Context) => ({ accounts: ctx.publishingAccounts, notices: ctx.publishingNotices });

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingBrowser', 'publishingAccounts', 'publishingNotices'],
  routes: [
    {id: 'account', fallback: true, forOperation: 'workspace', pattern: '/work/account', entrypoint: './../pages/publishing-account.astro'},
  ],
  native,
  nativeHandlers: publishingNativeHandlers(native, accountAdapters),
  requestContext(ctx) {
    const browser = ctx.publishingBrowser(accountAdapters(ctx));
    return async () => ({
      publishingAccountPage: (await browser()).accountPage,
    });
  },
});
