import { definePlugin } from '../../sdk/src/sdk.ts';
import { keycloakRealmAdmin, type RealmCredentials } from './keycloak-accounts.ts';
import type {} from './identity-plugin.ts';
import type {} from '../../runtime/src/data-access.ts';

export type InstalledIdentityPolicy = {
  issuer: URL;
  backchannel: URL;
  clientId?: string;
  session: { cookieName: string; csrfScope: string; localProvider: string };
  credentials?: RealmCredentials;
  realmPresentation?: boolean;
};

declare module 'cordis' {
  interface Context {
    installedIdentityPolicy: InstalledIdentityPolicy;
    installedWorkspaceIdentity: ReturnType<Context['workspaceIdentity']> & { admin?: ReturnType<typeof keycloakRealmAdmin> };
  }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['installedIdentityPolicy', 'workspaceIdentity', 'publishingDatabase', 'publishingDataAccess', 'identityRealmPresentation'],
  provides: ['installedWorkspaceIdentity'],
  async apply(ctx) {
    const policy = ctx.installedIdentityPolicy;
    const admin = policy.credentials && keycloakRealmAdmin(policy.issuer, policy.backchannel, policy.credentials);
    const identity = ctx.workspaceIdentity(policy.issuer, policy.backchannel, policy.session);
    await identity.checkDiscovery();
    if (admin && policy.realmPresentation) {
      await ctx.identityRealmPresentation(register => ctx.effect(register), admin, async () =>
        (await ctx.publishingDataAccess.workspaces.installedWorkspace(ctx.publishingDatabase))?.name ??
        policy.session.localProvider);
    }
    ctx.provide('installedWorkspaceIdentity', { ...identity, admin });
  },
  readiness: ctx => () => ctx.installedWorkspaceIdentity.checkDiscovery(),
});
