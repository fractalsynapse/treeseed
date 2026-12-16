import { definePlugin } from '../sdk.ts';
import { publishingIdentity } from './identity.ts';
import { publishingIdentityConfig } from './config.ts';

export default definePlugin({
  mount(ctx) {
    ctx.provide('publishingIdentity', (origin) => {
      const { issuer, identityOrigin, email } = publishingIdentityConfig();
      return publishingIdentity(ctx.publishingDatabase, origin, issuer, identityOrigin, email);
    });
  },
});
