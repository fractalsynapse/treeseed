import type { Pool } from 'pg';
import { browserAction } from './browser-action.ts';
import { browserSignInCookies, oidcBrowserFlow, workspaceSignInFlow } from './browser-flow.ts';
import { createBrowserIdentity } from './identity.ts';
import { completeIdentityLink } from './identity-link-workflow.ts';
import { freshAuthentication } from './identity-recovery.ts';
import { authenticatedAt } from './sign-in-changes.ts';
import type { BrowserSessions } from './session-workflow.ts';
import type { OidcHandoffs } from './oidc-handoffs.ts';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import type { BrowserSessionStorage } from './browser-sessions.ts';

type Action = ReturnType<typeof browserAction>;
type Tokens = Awaited<ReturnType<Awaited<ReturnType<typeof createBrowserIdentity>>['complete']>>;
type Claims = NonNullable<ReturnType<Tokens['claims']>>;
type Identity = { id: string; participantId: string };
type Session = NonNullable<Awaited<ReturnType<BrowserSessions['resolve']>>>;
type Check = { provider: string; connectionCheckId: string; connectionCheckRevision: number };
type Handoff = {
  destination: string; provider: string; linkParticipantId?: string; linkSessionProof?: string; afterProviderLogout: boolean;
  connectionCheckId?: string; connectionCheckRevision?: number; recoveryId?: string; reauthenticationIdentityId?: string;
};

type Setup = {
  required(): Promise<boolean>;
  destination(resume: string): URL;
  proofCookie: { name: string; lifetime: number };
  clearProof(request: Request): Promise<void>;
  issueProof(claims: Claims, subject: string, token: string): Promise<string | undefined>;
};

export type WorkspaceSignInPolicy = {
  origin: URL; issuer: URL; backchannel: URL; clientId: string; callback: string; scope: string;
  cookies: { proof: string; session: string }; sessions: BrowserSessions;
  localProvider: string; providerClaim: string; aliases: Readonly<Record<string, string>>;
  paths: { signIn: string; account: string; workspace: string; identityAdministration: string };
  safeResume(value?: string): string;
  signedOutDestination(resume: string): string;
  accountEditor(editor?: 'email' | 'password', failed?: boolean): string;
  continuation(id: string, request: Request): Promise<string | null | undefined>;
  providerAvailable(provider: string): Promise<boolean>;
  checkDestination(resume?: string): string;
  beginCheck(request: Request, id: string): Promise<Check | undefined>;
  recordCheck(request: Request, id: string, revision: number, passed: boolean): Promise<boolean | undefined>;
  recordRecovery(request: Request, id: string, provider: string, claims: Claims): Promise<boolean | undefined>;
  openRecovery(request: Request, current: Identity, bound: Identity): Promise<boolean>;
  lookupIdentity(provider: string, subject: string, claims: Claims): Promise<Identity | null | undefined>;
  allowLink?(provider: string, claims: Claims, participant: string): boolean;
  resolveSignIn(provider: string, claims: Claims, destination: string, existing: Identity | null | undefined): Promise<Identity | null | undefined>;
  setup?: Setup;
};

declare module 'cordis' {
  interface Context { workspaceSignInPolicy: WorkspaceSignInPolicy }
}

type Services = {
  pool: Pool; storage: BrowserSessionStorage; handoffs: OidcHandoffs;
  browserIdentity: typeof createBrowserIdentity;
  data: Pick<PublishingDataAccess, 'identities' | 'accountIntents'>;
};

export async function workspaceAccountSignIn({ pool, storage, handoffs, browserIdentity, data }: Services, policy: WorkspaceSignInPolicy) {
  const { origin, issuer, paths, sessions, localProvider, aliases, setup } = policy;
  const browser = await browserIdentity({ issuer, backchannel: policy.backchannel, clientId: policy.clientId,
    callback: new URL(policy.callback, origin), nonRepudiation: true });
  const cookies = browserSignInCookies(origin, policy.cookies);
  const flow = workspaceSignInFlow(oidcBrowserFlow<Handoff>(browser, handoffs, policy.scope), cookies, sessions);
  const isBroker = (provider?: string): provider is string => provider !== undefined && Object.hasOwn(aliases, provider);
  const isProvider = (provider?: string): provider is string => provider === localProvider || isBroker(provider);
  const verifiedSubject = (provider: string, claims: Claims) =>
    (provider === localProvider ? claims[policy.providerClaim] === undefined : claims[policy.providerClaim] === provider)
      && claims.email_verified === true && typeof claims.sub === 'string' && claims.sub ? claims.sub : null;
  const localPath = (url: URL) => url.pathname + url.search + url.hash;
  const checkUnavailable = `${paths.identityAdministration}?test=unavailable`;

  async function clearSetupProof(action: Action) {
    if (!setup || !action.cookie(setup.proofCookie.name)) return;
    await setup.clearProof(action.request);
    cookies.clearCookie(action, setup.proofCookie.name);
  }

  function providerRecovery(destination?: string, provider?: string) {
    const query = new URLSearchParams({ issue: 'provider' });
    const resume = policy.safeResume(destination);
    if (resume !== paths.workspace) query.set('continue', resume);
    if (isBroker(provider)) query.set('unavailable', provider);
    return `${paths.signIn}?${query}`;
  }

  async function startProvider(action: Action, input: Omit<Handoff, 'afterProviderLogout'> & {
    recover?: boolean; logoutHint?: string; verifySetup?: boolean;
  }) {
    const { provider, recover, logoutHint, verifySetup, ...handoff } = input;
    if (!isProvider(provider)) return action.redirect(providerRecovery(handoff.destination), 303);
    return flow.redirect(action, { ...handoff, provider, afterProviderLogout: Boolean(logoutHint) }, {
      scope: 'openid profile email', prompt: 'login',
      ...(provider === localProvider || handoff.recoveryId ? { max_age: '0' } : {}),
      ...(provider !== localProvider ? { kc_idp_hint: aliases[provider] } : {}),
      ...(recover && provider === localProvider ? { kc_action: 'UPDATE_PASSWORD' } : {}),
      ...(verifySetup ? { kc_action: 'VERIFY_EMAIL' } : {}),
    }, logoutHint);
  }

  function signOut(action: Action) {
    return flow.signOut(action, {
      clearExtensionProof: clearSetupProof,
      continue(current, logoutHint) {
        const destination = policy.signedOutDestination(policy.safeResume(current.query('continue')));
        return logoutHint ? startProvider(current, { provider: localProvider, destination, logoutHint }) : current.redirect(destination, 303);
      },
    });
  }

  async function begin(action: Action) {
    const { request } = action;
    const provider = action.query('provider');
    if (setup && await setup.required()) {
      const destination = setup.destination(policy.safeResume(action.query('continue')));
      if (provider !== localProvider) {
        destination.searchParams.set('verification', 'required');
        return action.redirect(localPath(destination), 303);
      }
      await clearSetupProof(action);
      const recover = action.query('recover') === '1';
      return startProvider(action, { provider, destination: localPath(destination), recover, verifySetup: !recover });
    }
    if (!isProvider(provider)) return action.redirect(providerRecovery(action.query('continue')));
    const reauthentication = action.query('reauthenticate');
    if (reauthentication) {
      const session = await sessions.resolve(request.headers.get('cookie'));
      const editor = provider === localProvider && session?.identityId
        ? await storage.intents.consumeReauthentication(pool, reauthentication, session.identityId, session.sessionDigest) : undefined;
      if (!editor || !session?.identityId) return action.redirect(policy.accountEditor(undefined, true), 303);
      return startProvider(action, { provider, destination: policy.accountEditor(editor), linkParticipantId: session.participantId,
        linkSessionProof: session.csrfToken, reauthenticationIdentityId: session.identityId });
    }
    const requestedLink = action.query('link');
    const check = action.query('test-connection');
    const linkSession = requestedLink || check ? await sessions.resolve(request.headers.get('cookie')) : null;
    if (check) {
      if (!linkSession || provider === localProvider || requestedLink) return action.redirect(checkUnavailable);
      try {
        const configuration = await policy.beginCheck(request, check);
        if (configuration?.provider !== provider) return action.redirect(checkUnavailable);
        return startProvider(action, { ...configuration, destination: policy.checkDestination(action.query('continue')),
          logoutHint: await sessions.providerLogoutHint(request), linkParticipantId: linkSession.participantId, linkSessionProof: linkSession.csrfToken });
      } catch { return action.redirect(checkUnavailable); }
    }
    if (provider !== localProvider && !await policy.providerAvailable(provider)) return action.redirect(providerRecovery(action.query('continue'), provider));
    const link = requestedLink && linkSession ? await data.accountIntents.consumeLink(pool, {
      id: requestedLink, participantId: linkSession.participantId, provider, sessionProof: linkSession.csrfToken,
    }) : undefined;
    if (requestedLink && !link) return action.redirect(`${paths.account}?issue=expired`);
    const intentId = action.query('intent');
    const stored = intentId ? await policy.continuation(intentId, request) : undefined;
    if (intentId && !stored) return action.redirect(`${paths.signIn}?issue=expired`);
    return startProvider(action, { provider, destination: linkSession ? paths.account : policy.safeResume(stored ?? action.query('continue')),
      recover: action.query('recover') === '1', logoutHint: linkSession ? await sessions.providerLogoutHint(request) : undefined,
      linkParticipantId: linkSession?.participantId, linkSessionProof: linkSession?.csrfToken, recoveryId: link?.recoveryId ?? undefined });
  }

  async function linkIdentity(action: Action, provider: string, current: Session, claims: Claims | undefined, subject: string | null,
    bound: Identity | null | undefined, logoutHint?: string,
  ) {
    if (bound && bound.participantId !== current.participantId && current.identityId) {
      const opened = await policy.openRecovery(action.request, { id: current.identityId, participantId: current.participantId }, bound);
      if (!opened) return action.redirect(`${paths.account}?issue=link`, 303);
      if (logoutHint) await sessions.updateProviderLogoutHint(action.request, logoutHint);
      return action.redirect(`${paths.account}?recovery=opened`, 303);
    }
    const linked = claims && subject && policy.allowLink?.(provider, claims, current.participantId) !== false
      && await completeIdentityLink(data.identities, pool, { participantId: current.participantId, issuer: issuer.href, provider, subject });
    if (linked && logoutHint) await sessions.updateProviderLogoutHint(action.request, logoutHint);
    return action.redirect(`${paths.account}?${linked ? `connected=${provider}` : 'issue=link'}`, 303);
  }

  function complete(action: Action) {
    const reauthenticationFailed = (destination: string) => `${destination}&verification=failed`;
    return flow.complete(action, {
      age: intent => intent.recoveryId || intent.reauthenticationIdentityId ? 600 : undefined,
      expired: (current, intent) => current.redirect(intent.reauthenticationIdentityId
        ? reauthenticationFailed(intent.destination) : `${paths.account}?issue=expired`, 303),
      failed: (current, intent) => intent.reauthenticationIdentityId ? current.redirect(reauthenticationFailed(intent.destination), 303) : undefined,
      retry: (current, intent, session) => startProvider(current, {
        provider: intent.provider, destination: intent.destination, linkParticipantId: session.participantId, linkSessionProof: session.csrfToken,
        connectionCheckId: intent.connectionCheckId ?? undefined, connectionCheckRevision: intent.connectionCheckRevision ?? undefined,
        recoveryId: intent.recoveryId ?? undefined,
      }),
      async verified(current, intent, session, tokens) {
        const { provider, destination } = intent;
        const claims = tokens.claims();
        const now = new Date();
        const authentication = provider === localProvider && claims?.iss === issuer.href ? authenticatedAt(claims.auth_time, now) : undefined;
        if (intent.reauthenticationIdentityId) {
          const refreshed = claims && claims[policy.providerClaim] === undefined && await flow.refreshSession(current, session, {
            identity: intent.reauthenticationIdentityId, issuer: issuer.href, subject: claims.sub, logoutHint: tokens.id_token,
            authenticatedAt: authentication, authTime: claims.auth_time, issuedAt: intent.issuedAt, now,
          });
          return current.redirect(refreshed ? destination : reauthenticationFailed(destination), 303);
        }
        const subject = claims ? verifiedSubject(provider, claims) : null;
        if (setup && await setup.required()) {
          const target = setup.destination(destination);
          const proof = provider === localProvider && claims?.iss === issuer.href && subject && tokens.id_token
            ? await setup.issueProof(claims, subject, tokens.id_token) : undefined;
          if (proof) {
            target.searchParams.delete('verification');
            cookies.setCookie(current, setup.proofCookie.name, proof, setup.proofCookie.lifetime);
          } else target.searchParams.set('verification', 'required');
          return current.redirect(localPath(target), 303);
        }
        if (intent.connectionCheckId && intent.connectionCheckRevision && session) {
          const saved = await policy.recordCheck(current.request, intent.connectionCheckId, intent.connectionCheckRevision, Boolean(subject));
          if (saved === undefined) return current.redirect(checkUnavailable, 303);
          if (tokens.id_token) await sessions.updateProviderLogoutHint(current.request, tokens.id_token);
          const result = new URL(destination, origin);
          result.searchParams.set('test', saved && subject ? 'passed' : 'failed');
          if (result.searchParams.has('tab') || result.searchParams.has('view')) result.searchParams.set('tested', intent.connectionCheckId);
          return current.redirect(result.pathname + result.search, 303);
        }
        if (provider !== localProvider && !await policy.providerAvailable(provider)) return current.redirect(providerRecovery(destination, provider), 303);
        if (intent.recoveryId && session) {
          const proved = claims && freshAuthentication(claims.auth_time, intent.issuedAt, new Date())
            && await policy.recordRecovery(current.request, intent.recoveryId, provider, claims);
          if (proved && tokens.id_token) await sessions.updateProviderLogoutHint(current.request, tokens.id_token);
          return current.redirect(`${paths.account}?${proved ? 'recovery=verified' : 'issue=recovery'}`, 303);
        }
        const existing = claims && subject ? await policy.lookupIdentity(provider, subject, claims) : null;
        if (session) return linkIdentity(current, provider, session, claims, subject, existing, tokens.id_token);
        const identity = claims ? await policy.resolveSignIn(provider, claims, destination, existing) : null;
        if (!identity || !tokens.id_token) return current.redirect(`${paths.signIn}?issue=account`, 303);
        return flow.establishSession(current, identity, destination, tokens.id_token, authentication);
      },
    });
  }

  return { origin, begin, complete, signOut,
    acceptsSignIn: (action: Action) => action.query('provider') !== undefined || action.query('sign-out') !== undefined,
    acceptsSignOut: (action: Action) => action.query('sign-out') === '1',
  };
}
