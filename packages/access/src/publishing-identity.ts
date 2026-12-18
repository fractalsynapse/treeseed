import type { BrowserSessionStorage } from './browser-sessions.ts';
import type { Pool } from 'pg';
import { createBrowserIdentity } from './identity.ts';
import { digestBrowserToken as digest, issueBrowserToken as token } from './session-tokens.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { authenticatedAt } from './sign-in-changes.ts';
import type { OidcHandoffs } from './oidc-handoffs.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';

export type Actor = { id: string; email: string; administrator: boolean };

export async function publishingIdentity(pool: Pool, sessions: BrowserSessionStorage, handoffs: OidcHandoffs, origin: URL, issuer: URL, identityOrigin: URL, administratorEmail: string) {
  const callback = new URL('/auth/callback', origin);
  const browser = await createBrowserIdentity({ issuer, backchannel: identityOrigin, clientId: 'treeseed-web', callback });

  const continuations = handoffs<{ account?: { subject: string; session: string; editor: 'email' | 'password' } }>('publication');

  async function begin(account?: { session: string; editor: 'email' | 'password' }) {
    const existing = account && await sessions.read(pool, digest(account.session));
    if (account && !existing) throw new PublishingError(403, 'Sign in before verifying your account.');
    const proof = browser.proof();
    const key = await continuations.issue(proof, account && existing
      ? { account: { subject: existing.principalId, session: digest(account.session), editor: account.editor } } : {});
    const url = await browser.authorize(proof, { scope: 'openid email', max_age: account ? '0' : '28800', ...(account ? { prompt: 'login' } : {}) });
    return { key, url };
  }

  async function complete(url: string, key: string | undefined, existingSession?: string) {
    const state = new URL(url).searchParams.get('state');
    const proof = key && state ? await continuations.consume(state, key) : undefined;
    if (!proof) throw new PublishingError(400, 'Sign-in expired. Start again.');
    const { account } = proof.payload;
    const response = await browser.complete(url, proof, account ? 0 : 28800)
      .catch(() => { throw new PublishingError(400, 'Sign-in could not be verified. Start again.'); });
    const claims = response.claims();
    if (!claims || typeof claims.email !== 'string' || claims.email_verified !== true || typeof claims.sub !== 'string') {
      throw new PublishingError(403, 'Verify your email with the identity provider before signing in.');
    }
    const email = claims.email;
    const subject = claims.sub;
    const session = token();
    const loginTime = authenticatedAt(claims.auth_time, new Date());
    if (account) {
      const destination = '/work/account?edit=' + account.editor;
      if (!existingSession || account.session !== digest(existingSession) || account.subject !== subject || !loginTime) {
        return { session: existingSession, destination: destination + '&verification=failed' };
      }
      const rotated = await sessions.rotate(pool, account.session, subject, digest(session), loginTime, response.id_token!, new Date());
      return rotated ? { session, destination } : { session: undefined, destination: '/auth/sign-in' };
    }
    await inTransaction(pool, async db => {
      await db.query('SELECT pg_advisory_xact_lock(759031060)');
      await db.query(`INSERT INTO tree_users (id, email, administrator)
        SELECT $1, $2, $3 AND NOT EXISTS (SELECT 1 FROM tree_users WHERE administrator)
        ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email`, [subject, email, email.toLowerCase() === administratorEmail]);
      const now = new Date();
      await sessions.expire(db, now);
      await sessions.insert(db, digest(session), { principalId: subject, identityId: subject, authenticatedAt: loginTime, expiresAt: new Date(now.getTime() + 8 * 60 * 60 * 1000) });
    });
    return { session, destination: '/work' };
  }

  async function actor(session: string | undefined) {
    if (!session) return undefined;
    const stored = await sessions.read(pool, digest(session));
    if (!stored) return undefined;
    const { rows: [user] } = await pool.query<Actor>('SELECT * FROM tree_users WHERE id = $1', [stored.principalId]);
    return user;
  }

  async function signOut(session: string | undefined) {
    if (session) await sessions.revoke(pool, digest(session));
  }

  return { begin, complete, actor, signOut, accountUrl: new URL(issuer.pathname + '/account/', issuer).href };
}
