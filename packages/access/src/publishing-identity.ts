import type { BrowserSessionStorage } from './browser-sessions.ts';
import type { Pool } from 'pg';
import { createBrowserIdentity, type BrowserIdentityProof } from './identity.ts';
import { digestBrowserToken as digest, issueBrowserToken as token } from './session-tokens.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';

export type Actor = { id: string; email: string; administrator: boolean };

export async function publishingIdentity(pool: Pool, sessions: BrowserSessionStorage, origin: URL, issuer: URL, identityOrigin: URL, administratorEmail: string) {
  const callback = new URL('/auth/callback', origin);
  const browser = await createBrowserIdentity({ issuer, backchannel: identityOrigin, clientId: 'treeseed-web', callback });

  async function begin() {
    const key = token();
    const proof = browser.proof();
    await pool.query('DELETE FROM tree_signins WHERE expires_at <= now()');
    await pool.query("INSERT INTO tree_signins VALUES ($1, $2, $3, $4, now() + interval '10 minutes')", [digest(key), proof.state, proof.verifier, proof.nonce]);
    const url = await browser.authorize(proof, { scope: 'openid email' });
    return { key, url };
  }

  async function complete(url: string, key: string | undefined) {
    const { rows: [proof] } = await pool.query<BrowserIdentityProof>(
      'DELETE FROM tree_signins WHERE token = $1 AND expires_at > now() RETURNING state, verifier, nonce', [digest(key ?? '')]);
    if (!proof) throw new PublishingError(400, 'Sign-in expired. Start again.');
    const response = await browser.complete(url, proof)
      .catch(() => { throw new PublishingError(400, 'Sign-in could not be verified. Start again.'); });
    const claims = response.claims();
    if (!claims || typeof claims.email !== 'string' || claims.email_verified !== true || typeof claims.sub !== 'string') {
      throw new PublishingError(403, 'Verify your email with the identity provider before signing in.');
    }
    const email = claims.email;
    const subject = claims.sub;
    const session = token();
    await inTransaction(pool, async db => {
      await db.query('SELECT pg_advisory_xact_lock(759031060)');
      await db.query(`INSERT INTO tree_users (id, email, administrator)
        SELECT $1, $2, $3 AND NOT EXISTS (SELECT 1 FROM tree_users WHERE administrator)
        ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email`, [subject, email, email.toLowerCase() === administratorEmail]);
      const now = new Date();
      await sessions.expire(db, now);
      await sessions.insert(db, digest(session), { principalId: subject, expiresAt: new Date(now.getTime() + 8 * 60 * 60 * 1000) });
    });
    return session;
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
