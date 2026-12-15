import { createHash, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import * as oidc from 'openid-client';
import { inTransaction } from '../postgres.ts';
import { PublishingError, type Actor } from '../publishing.ts';

const token = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export async function publishingIdentity(pool: Pool, origin: URL, issuer: URL, identityOrigin: URL, administratorEmail: string) {
  const client = await oidc.discovery(issuer, 'treeseed-web', undefined, undefined, {
    execute: issuer.protocol === 'http:' ? [oidc.allowInsecureRequests] : [],
    [oidc.customFetch]: (input, options) => {
      const url = new URL(input);
      if (url.origin !== issuer.origin) throw new Error('OIDC endpoint differs from the configured issuer origin.');
      const body = options.body instanceof Uint8Array ? new Uint8Array(options.body) : options.body;
      return fetch(new URL(url.pathname + url.search, identityOrigin), { ...options, body });
    },
  });
  const callback = new URL('/auth/callback', origin);

  async function begin() {
    const key = token();
    const state = oidc.randomState();
    const verifier = oidc.randomPKCECodeVerifier();
    const nonce = oidc.randomNonce();
    await pool.query('DELETE FROM tree_signins WHERE expires_at <= now()');
    await pool.query("INSERT INTO tree_signins VALUES ($1, $2, $3, $4, now() + interval '10 minutes')", [digest(key), state, verifier, nonce]);
    const url = oidc.buildAuthorizationUrl(client, {
      redirect_uri: callback.href, scope: 'openid email', state, nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
    });
    if (url.origin !== issuer.origin) throw new Error('OIDC authorization origin differs from the configured issuer.');
    return { key, url };
  }

  async function complete(url: string, key: string | undefined) {
    const { rows: [proof] } = await pool.query<{ state: string; verifier: string; nonce: string }>(
      'DELETE FROM tree_signins WHERE token = $1 AND expires_at > now() RETURNING state, verifier, nonce', [digest(key ?? '')]);
    if (!proof) throw new PublishingError(400, 'Sign-in expired. Start again.');
    const returned = new URL(callback);
    returned.search = new URL(url).search;
    const response = await oidc.authorizationCodeGrant(client, returned,
      { expectedState: proof.state, pkceCodeVerifier: proof.verifier, expectedNonce: proof.nonce, idTokenExpected: true })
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
      await db.query('DELETE FROM tree_sessions WHERE expires_at <= now()');
      await db.query("INSERT INTO tree_sessions VALUES ($1, $2, now() + interval '8 hours')", [digest(session), subject]);
    });
    return session;
  }

  async function actor(session: string | undefined) {
    if (!session) return undefined;
    const { rows: [user] } = await pool.query<Actor>(`SELECT u.* FROM tree_sessions s JOIN tree_users u ON u.id = s.user_id
      WHERE s.token = $1 AND s.expires_at > now()`, [digest(session)]);
    return user;
  }

  async function signOut(session: string | undefined) {
    if (session) await pool.query('DELETE FROM tree_sessions WHERE token = $1', [digest(session)]);
  }

  return { begin, complete, actor, signOut };
}
