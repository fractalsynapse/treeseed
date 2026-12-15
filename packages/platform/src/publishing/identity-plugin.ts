import { definePlugin } from '../sdk.ts';
import { publishingIdentity } from './identity.ts';
import { publishingIdentityConfig, publishingOrigin } from './config.ts';

export default definePlugin({
  async mount(ctx) {
    const origin = publishingOrigin();
    const { issuer, identityOrigin, email } = publishingIdentityConfig();
    ctx.provide('publishingIdentity', await publishingIdentity(ctx.publishingDatabase, origin, issuer, identityOrigin, email));
  },
});
