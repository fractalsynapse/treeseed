import { browserAction } from './browser-action.ts';
import { createBrowserIdentity } from './identity.ts';
import type { OidcHandoffs } from './oidc-handoffs.ts';

type Action = ReturnType<typeof browserAction>;
type Browser = Awaited<ReturnType<typeof createBrowserIdentity>>;

export function oidcBrowserFlow<Payload extends object>(browser: Browser, handoffs: OidcHandoffs, scope: string) {
  const continuations = handoffs<Payload>(scope);
  return {
    async begin(payload: Payload, parameters: Record<string, string>, logoutHint?: string) {
      const proof = browser.proof();
      const key = await continuations.issue(proof, payload);
      const url = logoutHint ? browser.signOut(logoutHint, proof.state) : await browser.authorize(proof, parameters);
      return { key, url };
    },
    consume(url: string, key: string | undefined) {
      const state = new URL(url).searchParams.get('state');
      return key && state ? continuations.consume(state, key) : undefined;
    },
    complete: browser.complete,
  };
}

export function browserSignInCookies(origin: URL, names: { proof: string; session: string }) {
  const attributes = { path: '/', secure: origin.protocol === 'https:', httpOnly: true, sameSite: 'Lax' as const };
  return {
    proof: (action: Action) => action.cookie(names.proof),
    session: (action: Action) => action.cookie(names.session),
    setProof(action: Action, token: string) { action.setCookie(names.proof, token, { ...attributes, maxAge: 600 }); },
    clearProof(action: Action) { action.setCookie(names.proof, '', { ...attributes, maxAge: 0 }); },
    setSession(action: Action, session: string, lifetime: { expires: Date } | { maxAge: number }) {
      action.setCookie(names.session, session, { ...attributes, ...lifetime });
    },
    clearSession(action: Action) { action.setCookie(names.session, '', { ...attributes, maxAge: 0 }); },
    clearCookie(action: Action, name: string) { action.setCookie(name, '', { ...attributes, maxAge: 0 }); },
    setCookie(action: Action, name: string, value: string, maxAge: number) { action.setCookie(name, value, { ...attributes, maxAge }); },
  };
}

export function browserSignInHandlers(
  routes: { signIn: string; signOut: string; callback: string },
  options: {
    origin: URL;
    acceptsSignIn?: (action: Action) => boolean;
    acceptsSignOut?: (action: Action) => boolean;
    begin: (action: Action) => Promise<Response>;
    complete: (action: Action) => Promise<Response>;
    signOut: (action: Action) => Promise<Response>;
  },
) {
  return {
    [routes.signIn]: (request: Request) => {
      const action = browserAction(request);
      if (options.acceptsSignIn && !options.acceptsSignIn(action)) return;
      return options.begin(action);
    },
    [routes.signOut]: (request: Request) => {
      const action = browserAction(request);
      if (request.headers.get('origin') !== options.origin.origin || (options.acceptsSignOut && !options.acceptsSignOut(action))) {
        return action.body(null, 403);
      }
      return options.signOut(action);
    },
    [routes.callback]: (request: Request) => options.complete(browserAction(request)),
  };
}
