import { definePlugin } from '../../sdk/src/sdk.ts';
import { publishingIdentityConfig, publishingOrigin } from '../../runtime/src/config.ts';
import type { RealmCredentials } from './keycloak-accounts.ts';
import type {} from './installed-identity.ts';

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  provides: ['installedIdentityPolicy'],
  apply(ctx) {
    const { issuer, identityOrigin: backchannel, clientId: browserClientId } = publishingIdentityConfig();
    const origin = publishingOrigin();
    const local = origin.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(origin.hostname);
    const { TREESEED_KEYCLOAK_ADMIN_CLIENT_ID: clientId, TREESEED_KEYCLOAK_ADMIN_CLIENT_SECRET: clientSecret,
      TREESEED_LOCAL_ACCOUNT_ADMIN_PASSWORD: password } = process.env;
    const credentials: RealmCredentials | undefined = clientId && clientSecret ? { clientId, clientSecret }
      : local && password ? { username: 'local-admin', password } : undefined;
    ctx.provide('installedIdentityPolicy', {
      issuer, backchannel, credentials, clientId: browserClientId,
      session: { cookieName: 'treeseed_session', csrfScope: 'treeseed:browser', localProvider: 'local' },
    });
  },
});
