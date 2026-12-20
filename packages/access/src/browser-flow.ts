import { browserAction } from './browser-action.ts';
import { createBrowserIdentity } from './identity.ts';
import type { OidcHandoffs } from './oidc-handoffs.ts';
import type { BrowserSessions } from './session-workflow.ts';
import { freshAuthentication } from './identity-recovery.ts';

type Action = ReturnType<typeof browserAction>;
type Browser = Awaited<ReturnType<typeof createBrowserIdentity>>;
type Tokens = Awaited<ReturnType<Browser['complete']>>;

export function verifiedSubject(claims: { email_verified?: unknown; sub?: unknown } | undefined) {
  return claims?.email_verified === true && typeof claims.sub === 'string' ? claims.sub : undefined;
}

export function oidcBrowserFlow<Payload extends object>(browser: Browser, handoffs: OidcHandoffs, scope: string) {
  const continuations = handoffs<Payload>(scope);
  type Proof = NonNullable<Awaited<ReturnType<typeof continuations.consume>>>;
  return {
    async begin(payload: Payload, parameters: Record<string, string>, logoutHint?: string) {
      const proof = browser.proof();
      const key = await continuations.issue(proof, payload);
      const url = logoutHint ? browser.signOut(logoutHint, proof.state) : await browser.authorize(proof, parameters);
      return { key, url };
    },
    async finish<State, Result>(url: string, key: string | undefined, policy: {
      unavailable(): Result;
      prepare(proof: Proof): Promise<{ early: Result } | { state: State; maximumAge?: number }>;
      verified(proof: Proof, tokens: Tokens, state: State): Promise<Result>;
      failed(proof: Proof, error: unknown, stage: 'prepare' | 'exchange' | 'verified'): Result;
    }): Promise<Result> {
      const state = new URL(url).searchParams.get('state');
      const proof = key && state ? await continuations.consume(state, key) : undefined;
      if (!proof) return policy.unavailable();
      let stage: 'prepare' | 'exchange' | 'verified' = 'prepare';
      try {
        const ready = await policy.prepare(proof);
        if ('early' in ready) return ready.early;
        stage = 'exchange';
        const tokens = await browser.complete(url, proof, ready.maximumAge);
        stage = 'verified';
        return await policy.verified(proof, tokens, ready.state);
      } catch (error) {
        return policy.failed(proof, error, stage);
      }
    },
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

export function workspaceSignInFlow<Payload extends LinkHandoff>(flow: ReturnType<typeof oidcBrowserFlow<Payload>>,
  cookies: ReturnType<typeof browserSignInCookies>, sessions: BrowserSessions,
) {
  type Proof = Parameters<Parameters<typeof flow.finish>[2]['prepare']>[0];
  const intent = (proof: Proof) => ({ ...proof, ...proof.payload });
  type Handoff = ReturnType<typeof intent>;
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
      return flow.finish<Session | null, Response>(action.request.url, proof, {
        unavailable: () => action.text('This sign-in request is unavailable. Return to sign in and try again.', 400),
        async prepare(handoff) {
          const details = intent(handoff);
          const current = details.linkParticipantId ? await sessions.resolve(action.request.headers.get('cookie')) : null;
          if (details.linkParticipantId && (!current || current.participantId !== details.linkParticipantId || current.csrfToken !== details.linkSessionProof)) {
            return { early: policy.expired(action, details) };
          }
          if (details.afterProviderLogout) {
            return { early: current ? await policy.retry(action, details, current) : action.redirect(details.destination, 303) };
          }
          return { state: current, maximumAge: policy.age(details) };
        },
        verified: (handoff, tokens, current) => policy.verified(action, intent(handoff), current, tokens),
        failed: handoff => policy.failed?.(action, intent(handoff))
          ?? action.text('The provider response could not be verified. Return to sign in and try again.', 400),
      });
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
