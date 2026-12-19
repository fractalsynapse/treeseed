import { definePlugin } from '../../sdk/src/sdk.ts';
import { browserSignInCookies, browserSignInHandlers, oidcBrowserFlow } from './browser-flow.ts';
import { readParticipantAccount } from './workspace-account.ts';
import { workspaceSignInSettings } from './sign-in-presentation.ts';
import { accountSignInChanges } from './sign-in-changes.ts';
import { completeIdentityLink, identityLinkWorkflow } from './identity-link-workflow.ts';
import { createBrowserIdentity } from './identity.ts';
import { publishingIdentity } from './publishing-identity.ts';
import { publishingIdentityConfig } from '../../runtime/src/config.ts';
import type {} from '../../runtime/src/database.ts';
import type {} from './oidc-handoffs.ts';

const browserSignIn = { cookies: browserSignInCookies, handlers: browserSignInHandlers, flow: oidcBrowserFlow, completeIdentityLink };
const accountWorkflows = { accountSignInChanges, workspaceSignInSettings, identityLinkWorkflow, readParticipantAccount };

declare module 'cordis' {
  interface Context {
    browserIdentity: typeof createBrowserIdentity;
    browserSignIn: typeof browserSignIn;
    accountWorkflows: typeof accountWorkflows;
    publishingIdentity: (origin: URL) => ReturnType<typeof publishingIdentity>;
  }
}

export default definePlugin({
  provides: ['publishingIdentity', 'browserIdentity', 'browserSignIn', 'accountWorkflows'],
  inject: ['publishingDatabase','browserSessionStorage','oidcHandoffs'],
  apply(ctx) {
    ctx.provide('browserIdentity', createBrowserIdentity);
    ctx.provide('browserSignIn', browserSignIn);
    ctx.provide('accountWorkflows', accountWorkflows);
    ctx.provide('publishingIdentity', (origin) => {
      const { issuer, identityOrigin, email } = publishingIdentityConfig();
      return publishingIdentity(ctx.publishingDatabase, ctx.browserSessionStorage, ctx.oidcHandoffs, origin, issuer, identityOrigin, email);
    });
  },
});
