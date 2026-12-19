import { browserAction } from './browser-action.ts';
import { createBrowserIdentity } from './identity.ts';
import type { OidcHandoffs } from './oidc-handoffs.ts';
import type { BrowserSessions } from './session-workflow.ts';
import { freshAuthentication } from './identity-recovery.ts';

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

type LinkHandoff = { afterProviderLogout: boolean; destination: string; linkParticipantId?: string; linkSessionProof?: string };
type Session = NonNullable<Awaited<ReturnType<BrowserSessions['resolve']>>>;
type Tokens = Awaited<ReturnType<Browser['complete']>>;

export function workspaceSignInFlow<Payload extends LinkHandoff>(flow: ReturnType<typeof oidcBrowserFlow<Payload>>,
  cookies: ReturnType<typeof browserSignInCookies>, sessions: BrowserSessions,
) {
  type Handoff = NonNullable<Awaited<ReturnType<typeof flow.consume>>> & Payload;
  return {
    async redirect(action: Action, payload: Payload, parameters: Record<string, string>, logoutHint?: string) {
      const { key, url } = await flow.begin(payload, parameters, logoutHint);
      cookies.setProof(action, key);
      action.header('Cache-Control', 'private, no-store');
      action.header('Referrer-Policy', 'no-referrer');
      return action.redirect(url.href);
    },
    async signOut(action: Action, policy: {
      clearExtensionProof(action: Action): Promise<void>;
      continue(action: Action, logoutHint: string | undefined): Response | Promise<Response>;
    }) {
      const csrf = (await action.request.formData()).get('csrf');
      const logoutHint = await sessions.providerLogoutHint(action.request);
      if (!await sessions.end(action.request, typeof csrf === 'string' ? csrf : null)) return action.body(null, 403);
      await policy.clearExtensionProof(action);
      cookies.clearSession(action);
      return policy.continue(action, logoutHint ?? undefined);
    },
    async establishSession(action: Action, identity: { id: string; participantId: string }, destination: string,
      logoutHint: string, authenticatedAt?: Date,
    ) {
      const session = await sessions.issue(identity.participantId, new Date(Date.now() + 8 * 60 * 60 * 1000),
        { id: identity.id, logoutHint, authenticatedAt });
      cookies.setSession(action, session.identifier, { expires: session.expiresAt });
      return action.redirect(destination, 303);
    },
    async refreshSession(action: Action, current: Session | null, proof: {
      identity: string; issuer: string; subject: unknown; logoutHint?: string;
      authenticatedAt?: Date; authTime: unknown; issuedAt: Date; now: Date;
    }) {
      if (!current || current.identityId !== proof.identity || typeof proof.subject !== 'string' || !proof.logoutHint ||
        !proof.authenticatedAt || !freshAuthentication(proof.authTime, proof.issuedAt, proof.now)) return false;
      const refreshed = await sessions.reauthenticate(current.sessionDigest, current.identityId, proof.issuer,
        proof.subject, proof.authenticatedAt, proof.logoutHint);
      if (!refreshed) return false;
      cookies.setSession(action, refreshed.identifier, { expires: refreshed.expiresAt });
      return true;
    },
    async complete(action: Action, policy: {
      age(handoff: Handoff): number | undefined;
      retry(action: Action, handoff: Handoff, session: Session): Promise<Response>;
      expired(action: Action, handoff: Handoff): Response;
      failed?(action: Action, handoff: Handoff): Response | undefined;
      verified(action: Action, handoff: Handoff, session: Session | null, tokens: Tokens): Promise<Response>;
    }) {
      const proof = cookies.proof(action);
      cookies.clearProof(action);
      const handoff = await flow.consume(action.request.url, proof);
      if (!handoff) return action.text('This sign-in request is unavailable. Return to sign in and try again.', 400);
      const intent = { ...handoff, ...handoff.payload };
      try {
        const current = intent.linkParticipantId ? await sessions.resolve(action.request.headers.get('cookie')) : null;
        if (intent.linkParticipantId && (!current || current.participantId !== intent.linkParticipantId || current.csrfToken !== intent.linkSessionProof)) {
          return policy.expired(action, intent);
        }
        if (intent.afterProviderLogout && current) return policy.retry(action, intent, current);
        if (intent.afterProviderLogout) return action.redirect(intent.destination, 303);
        const tokens = await flow.complete(action.request.url, intent, policy.age(intent));
        return await policy.verified(action, intent, current, tokens);
      } catch {
        return policy.failed?.(action, intent) ?? action.text('The provider response could not be verified. Return to sign in and try again.', 400);
      }
    },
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
