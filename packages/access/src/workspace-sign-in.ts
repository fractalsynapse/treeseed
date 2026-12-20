import { definePlugin, type NativeHandler } from '../../sdk/src/sdk.ts';
import { workspaceAccountSignIn } from './workspace-account-sign-in.ts';
import { browserSignInHandlers } from './browser-flow.ts';

declare module 'cordis' {
  interface Context { workspaceSignIn: Parameters<typeof browserSignInHandlers>[1] }
}

const routes = { signIn: 'workspace-sign-in', signOut: 'workspace-sign-out', callback: 'identity-return' };

export default definePlugin({
  catalogScoped: true,
  provides: ['workspaceSignIn'],
  inject: ['workspaceSignInPolicy', 'publishingDatabase', 'browserSessionStorage', 'oidcHandoffs', 'browserIdentity', 'publishingDataAccess'],
  async apply(ctx) {
    ctx.provide('workspaceSignIn', await workspaceAccountSignIn({ pool: ctx.publishingDatabase, storage: ctx.browserSessionStorage,
      handoffs: ctx.oidcHandoffs, browserIdentity: ctx.browserIdentity, data: ctx.publishingDataAccess }, ctx.workspaceSignInPolicy));
  },
  native: [
    { id: routes.signIn, method: 'GET', path: '/sign-in', fallthrough: true, forOperation: 'createContinuation' },
    { id: routes.signOut, method: 'POST', path: '/sign-in', forOperation: 'createContinuation' },
    { id: routes.callback, method: 'GET', path: '/auth/oidc/callback', forOperation: 'createContinuation' },
  ],
  nativeHandlers(ctx): Readonly<Record<string, NativeHandler>> {
    return browserSignInHandlers(routes, ctx.workspaceSignIn);
  },
});

export type { WorkspaceSignInPolicy } from './workspace-account-sign-in.ts';
