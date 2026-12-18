import { browserSessionTokens, digestBrowserToken as digest, isBrowserToken, issueBrowserToken, validBrowserCsrf } from './session-tokens.ts';
import type { BrowserSessionStorage } from './browser-sessions.ts';
import type { Pool, PoolClient } from 'pg';
import { inTransaction } from '../../runtime/src/postgres.ts';

type SessionIdentity = { id: string; logoutHint?: string; authenticatedAt?: Date };

export async function issueSession(db: PoolClient, storage: BrowserSessionStorage, principalId: string, expiresAt: Date,
  identity: SessionIdentity | undefined, now: Date) {
  if (!principalId || expiresAt <= now || !Number.isFinite(expiresAt.valueOf())) throw new Error('Invalid browser session expiry or participant.');
  const identifier = issueBrowserToken();
  await storage.insert(db, digest(identifier), { principalId, expiresAt,
    identityId: identity?.id, logoutHint: identity?.logoutHint, authenticatedAt: identity?.authenticatedAt });
  return identifier;
}

export function createBrowserSessions(pool: Pool, storage: BrowserSessionStorage, policy: { cookieName: string; csrfScope: string; localProvider: string }, now: () => Date = () => new Date()) {
  const { fromCookie: cookieIdentifier, csrf: csrfFor } = browserSessionTokens(policy.cookieName, policy.csrfScope);
  return {
    async issue(participantId: string, expiresAt: Date, identity?: { id: string; logoutHint: string; authenticatedAt?: Date }) {
      const identifier = await inTransaction(pool, async db => {
        if (identity && !await storage.identities.lockForSession(db, identity.id, participantId)) {
          throw new Error('The sign-in identity is unavailable.');
        }
        return issueSession(db, storage, participantId, expiresAt, identity, now());
      });
      return { identifier, csrfToken: csrfFor(identifier), expiresAt };
    },
    async reauthenticate(sessionDigest: string, identityId: string, issuer: string, subject: string, authenticatedAt: Date, logoutHint: string) {
      return inTransaction(pool, async db => {
        const participant = await storage.identities.lockReauthentication(db, identityId, { issuer, subject, provider: policy.localProvider });
        if (!participant) return undefined;
        const session = await storage.read(db, sessionDigest, now());
        if (session?.principalId !== participant) return undefined;
        const identifier = issueBrowserToken();
        const rotated = await storage.rotate(db, sessionDigest, identityId, digest(identifier), authenticatedAt, logoutHint, now());
        return rotated ? { identifier, expiresAt: rotated.expiresAt } : undefined;
      });
    },
    async resolve(cookies: string | null) {
      const identifier = cookieIdentifier(cookies);
      if (!identifier) return null;
      const sessionDigest = digest(identifier);
      const session = await storage.read(pool, sessionDigest, now());
      return session ? { participantId: session.principalId, expiresAt: session.expiresAt, csrfToken: csrfFor(identifier), sessionDigest,
        ...(session.identityId ? { identityId: session.identityId } : {}) } : null;
    },
    async revoke(identifier: string) {
      if (isBrowserToken(identifier)) await storage.revoke(pool, digest(identifier));
    },
    async providerLogoutHint(request: Request) {
      const identifier = cookieIdentifier(request.headers.get('cookie'));
      if (!identifier) return undefined;
      return (await storage.read(pool, digest(identifier), now()))?.logoutHint ?? undefined;
    },
    async updateProviderLogoutHint(request: Request, idToken: string) {
      const identifier = cookieIdentifier(request.headers.get('cookie'));
      if (identifier) await storage.updateLogoutHint(pool, digest(identifier), idToken, now());
    },
    async end(request: Request, csrf: string | null) {
      const identifier = cookieIdentifier(request.headers.get('cookie'));
      if (!identifier || !validBrowserCsrf(csrfFor(identifier), csrf)) return false;
      await storage.revoke(pool, digest(identifier));
      return true;
    },
  };
}

export type BrowserSessions = ReturnType<typeof createBrowserSessions>;
