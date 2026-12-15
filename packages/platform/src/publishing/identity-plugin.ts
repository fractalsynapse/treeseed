import { definePlugin } from '../sdk.ts';
import { publishingIdentity } from './identity.ts';
import { publishingOrigin } from './services.ts';

export default definePlugin({
  async mount(ctx) {
    const origin = publishingOrigin();
    const issuer = new URL(process.env.TREESEED_ISSUER ?? 'http://127.0.0.1:18181/realms/treeseed');
    const identityOrigin = new URL(process.env.TREESEED_IDENTITY_ORIGIN ?? issuer.origin);
    const email = process.env.TREESEED_ADMIN_EMAIL?.trim().toLowerCase();
    if (!email) throw new Error('Set TREESEED_ADMIN_EMAIL to the initial administrator’s verified email.');
    ctx.provide('publishingIdentity', await publishingIdentity(ctx.publishingDatabase, origin, issuer, identityOrigin, email));
  },
});
