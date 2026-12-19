import { definePlugin, type NativeHandler } from '../../sdk/src/sdk.ts';
import { browserSignInHandlers } from './browser-flow.ts';

declare module 'cordis' {
  interface Context { workspaceSignIn: Parameters<typeof browserSignInHandlers>[1] }
}

const routes = { signIn: 'workspace-sign-in', signOut: 'workspace-sign-out', callback: 'identity-return' };

export default definePlugin({
  catalogScoped: true,
  inject: ['workspaceSignIn'],
  native: [
    { id: routes.signIn, method: 'GET', path: '/sign-in', fallthrough: true, forOperation: 'createContinuation' },
    { id: routes.signOut, method: 'POST', path: '/sign-in', forOperation: 'createContinuation' },
    { id: routes.callback, method: 'GET', path: '/auth/oidc/callback', forOperation: 'createContinuation' },
  ],
  nativeHandlers(ctx): Readonly<Record<string, NativeHandler>> {
    return browserSignInHandlers(routes, ctx.workspaceSignIn);
  },
});
