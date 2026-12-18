import { definePlugin } from '../../sdk/src/sdk.ts';
import { createBrowserIdentity } from './identity.ts';
import { publishingIdentity } from './publishing-identity.ts';
import { publishingIdentityConfig } from '../../runtime/src/config.ts';
import type {} from '../../runtime/src/database.ts';
import type {} from './oidc-handoffs.ts';

declare module 'cordis' {
  interface Context {
    browserIdentity: typeof createBrowserIdentity;
    publishingIdentity: (origin: URL) => ReturnType<typeof publishingIdentity>;
  }
}

export default definePlugin({
  provides: ['publishingIdentity', 'browserIdentity'],
  inject: ['publishingDatabase','browserSessionStorage','oidcHandoffs'],
  apply(ctx) {
    ctx.provide('browserIdentity', createBrowserIdentity);
    ctx.provide('publishingIdentity', (origin) => {
      const { issuer, identityOrigin, email } = publishingIdentityConfig();
      return publishingIdentity(ctx.publishingDatabase, ctx.browserSessionStorage, ctx.oidcHandoffs, origin, issuer, identityOrigin, email);
    });
  },
});
