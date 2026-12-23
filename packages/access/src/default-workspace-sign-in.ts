import { definePlugin } from '../../sdk/src/sdk.ts';
import { defaultPublishingClientId, publishingOrigin } from '../../runtime/src/config.ts';
import { browserSignInCookies } from './browser-flow.ts';
import { accessPath } from './default-workspace-access.ts';
import { publishingBrokerClaim, publishingIdentityDestination } from './publishing-identity.ts';
import { workspaceAccountSignIn } from './workspace-account-sign-in.ts';
import { standaloneWorkspaceId } from '../../workspace/src/working-groups.ts';
import type {} from './workspace-sign-in.ts';
import type {} from '../../publication/src/publishing-transfers.ts';

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  provides: ['workspaceSignInPolicy'],
  inject: ['publishingIdentity', 'publishingTransfers', 'publishingAccess', 'publishingBrokers', 'workspaceRecovery',
    'workspaceIdentityConnections', 'installedWorkspaceIdentity', 'installedIdentityPolicy', 'publishingDatabase',
    'publishingDataAccess', 'browserSessionStorage', 'oidcHandoffs', 'browserIdentity'],
  apply(ctx) {
    const origin = publishingOrigin();
    const cookies = browserSignInCookies(origin, { proof: 'treeseed_signin', session: 'treeseed_session' });
    const identity = () => ctx.publishingIdentity(origin);
    const { issuer, backchannel, clientId = defaultPublishingClientId } = ctx.installedIdentityPolicy;
    const { publishingAccess: access, workspaceIdentityConnections: connections } = ctx;
    let extended: ReturnType<typeof workspaceAccountSignIn> | undefined;
    const proofFlow = () => extended ??= workspaceAccountSignIn({
      pool: ctx.publishingDatabase, storage: ctx.browserSessionStorage, handoffs: ctx.oidcHandoffs,
      browserIdentity: ctx.browserIdentity, data: ctx.publishingDataAccess,
    }, {
      origin, issuer, backchannel, clientId, callback: '/auth/identity/callback', scope: 'publication-identity',
      cookies: { proof: 'treeseed_identity_proof', session: 'treeseed_session' },
      sessions: ctx.installedWorkspaceIdentity.sessions, localProvider: 'local', providerClaim: publishingBrokerClaim,
      aliases: Object.fromEntries(Object.entries(ctx.publishingBrokers.references).map(([id, { alias }]) => [id, alias ?? id])),
      paths: { signIn: '/auth/sign-in', account: accessPath, workspace: '/work', identityAdministration: accessPath },
      safeResume: publishingIdentityDestination,
      signedOutDestination: () => '/',
      accountEditor: (editor, failed) => `/work/account?edit=${editor ?? 'password'}${failed ? '&verification=failed' : ''}`,
      continuation: async () => undefined,
      providerAvailable: provider => ctx.publishingBrokers.available(provider),
      checkDestination: () => accessPath,
      async beginCheck(request, id) {
        const actor = await access.principal(request);
        return actor ? connections.beginCheck(actor as never, id) : undefined;
      },
      async recordCheck(request, id, revision, passed) {
        const actor = await access.principal(request);
        return actor ? connections.reportCheck(actor as never, id, revision, passed) : undefined;
      },
      async recordRecovery(request, id, provider, claims) {
        const actor = await access.principal(request);
        return actor && ctx.workspaceRecovery.prove(actor, id, provider, issuer.href, claims.sub, new Date());
      },
      async openRecovery(request, current, bound) {
        const actor = await access.principal(request);
        if (!actor || actor.id !== current.participantId) return false;
        await ctx.workspaceRecovery.open(actor.workspaceId, current, bound);
        return true;
      },
      lookupIdentity: (provider, subject) => ctx.publishingDataAccess.identities.find(ctx.publishingDatabase,
        { provider, subject, issuer: issuer.href }, standaloneWorkspaceId),
      allowLink: provider => provider !== 'local',
      async resolveSignIn(_provider, _claims, _destination, existing) { return existing; },
    });
    ctx.provide('workspaceSignInPolicy', {
      origin,
      async begin(action) {
        if (action.query('provider')) return (await proofFlow()).begin(action);
        if (action.query('issue')) return action.redirect(accessPath, 303);
        const { key, url } = await (await identity()).begin(undefined, action.query('continue'));
        cookies.setProof(action, key);
        return action.redirect(url.href, 303);
      },
      async complete(action) {
        const account = await identity();
        const { session, destination } = await account.complete(action.request.url, cookies.proof(action), cookies.session(action));
        const actor = await account.actor(session);
        if (actor) await ctx.publishingTransfers.claimGrants(actor);
        cookies.clearProof(action);
        if (session) cookies.setSession(action, session, { maxAge: 28800 });
        return action.redirect(destination, 303);
      },
      async completeIdentity(action) { return (await proofFlow()).complete(action); },
      async signOut(action) {
        await (await identity()).signOut(cookies.session(action));
        cookies.clearSession(action);
        return action.redirect('/', 303);
      },
    });
  },
});
