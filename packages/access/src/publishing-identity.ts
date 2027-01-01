import type { BrowserSessionStorage } from './browser-sessions.ts';
import type { Pool } from 'pg';
import { createBrowserIdentity } from './identity.ts';
import { oidcBrowserFlow, verifiedSubject } from './browser-flow.ts';
import { digestBrowserToken as digest, issueBrowserToken as token } from './session-tokens.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { defaultPublishingClientId } from '../../runtime/src/config.ts';
import { issueSession } from './session-workflow.ts';
import { authenticatedAt } from './sign-in-changes.ts';
import type { OidcHandoffs } from './oidc-handoffs.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import { standaloneWorkspaceId } from '../../workspace/src/working-groups.ts';
import { participantIdentities } from './participant-identities.ts';

export const publishingBrokerClaim = 'treeseed_provider';

export function publishingIdentityDestination(value?: string) {
  return value && (/^\/work\/invitations\/[0-9a-f-]{36}$/.test(value) ||
    /^\/work\/drafts\/[0-9a-f-]{36}(?:\/preview\?revision=[1-9][0-9]{0,9})?$/.test(value) ||
    /^\/work\/collections\/[0-9a-f-]{36}(?:\?tab=history|\/reviews\/[0-9a-f-]{36})?$/.test(value) ||
    /^\/work\/collections\/[0-9a-f-]{36}\/(?:changes\/[0-9a-f-]{36}|releases\/[0-9a-f-]{36}\/change(?:\?action=(?:erratum|successor|withdraw))?)$/.test(value) ||
    /^\/work\/transfers\/restore\/[0-9a-f-]{36}$/.test(value) ||
    /^\/work\/books\/[0-9a-f-]{36}\/review\?edition=[0-9a-f-]{36}(?:&section=[a-z0-9-]{1,120})?$/.test(value) ||
    /^\/work\/groups\/[0-9a-f-]{36}\?tab=people(?:&request=[0-9a-f-]{36})?$/.test(value)) ? value : '/work';
}

export type Actor = { id: string; email: string; administrator: boolean };

export async function publishingIdentity(pool: Pool, sessions: BrowserSessionStorage, handoffs: OidcHandoffs,
  origin: URL, issuer: URL, identityOrigin: URL, administratorEmail: string, clientId = defaultPublishingClientId) {
  const callback = new URL('/auth/callback', origin);
  const browser = await createBrowserIdentity({ issuer, backchannel: identityOrigin, clientId, callback });

  const browserFlow = oidcBrowserFlow<{ account?: { subject: string; identity: string; session: string; editor: 'email' | 'password' }; destination?: string }>(browser, handoffs, 'publication');

  async function begin(account?: { session: string; editor: 'email' | 'password' }, destination?: string) {
    const existing = account && await sessions.read(pool, digest(account.session));
    if (account && !existing?.identityId) throw new PublishingError(403, 'Sign in before verifying your account.');
    return browserFlow.begin(account && existing?.identityId
      ? { account: { subject: existing.principalId, identity: existing.identityId, session: digest(account.session), editor: account.editor } }
      : { destination: publishingIdentityDestination(destination) },
    { scope: 'openid email', max_age: account ? '0' : '28800', ...(account ? { prompt: 'login' } : {}) });
  }

  function complete(url: string, key: string | undefined, existingSession?: string) {
    return browserFlow.finish<null, { session?: string; destination: string }>(url, key, {
      unavailable() { throw new PublishingError(400, 'Sign-in expired. Start again.'); },
      async prepare({ payload }) { return { state: null, maximumAge: payload.account ? 0 : 28800 }; },
      failed(_proof, error, stage) {
        if (stage === 'exchange') throw new PublishingError(400, 'Sign-in could not be verified. Start again.');
        throw error;
      },
      async verified({ payload: { account, destination: resume } }, response) {
        const claims = response.claims();
        const subject = verifiedSubject(claims);
        if (typeof claims?.email !== 'string' || subject === undefined || claims[publishingBrokerClaim] !== undefined) {
          throw new PublishingError(403, 'Verify your email with the identity provider before signing in.');
        }
        const email = claims.email;
        const loginTime = authenticatedAt(claims.auth_time, new Date());
        if (account) {
          const destination = '/work/account?edit=' + account.editor;
          if (!existingSession || account.session !== digest(existingSession) || account.subject !== subject || !loginTime) {
            return { session: existingSession, destination: destination + '&verification=failed' };
          }
          const session = token();
          const rotated = await sessions.rotate(pool, account.session, account.identity, digest(session), loginTime, response.id_token!, new Date());
          return rotated ? { session, destination } : { session: undefined, destination: '/auth/sign-in' };
        }
        const session = await inTransaction(pool, async db => {
          await db.query('SELECT pg_advisory_xact_lock(759031060)');
          await db.query(`INSERT INTO tree_users (id, email, administrator)
            SELECT $1, $2, $3 AND NOT EXISTS (SELECT 1 FROM tree_users WHERE administrator)
            ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email`, [subject, email, email.toLowerCase() === administratorEmail]);
          const binding = { issuer: issuer.href, provider: 'local', subject };
          const { rows: [profile] } = await db.query<{ preferred_display_name: string | null }>(
            'SELECT preferred_display_name FROM tree_users WHERE id=$1', [subject]);
          const name = profile?.preferred_display_name ?? (typeof claims.name === 'string' && claims.name.trim() ? claims.name.trim() : email);
          const identity = await participantIdentities.enroll(db, standaloneWorkspaceId, subject, name.slice(0, 240), binding);
          if (!identity || identity.participantId !== subject) throw new PublishingError(403, 'The sign-in identity is unavailable.');
          await participantIdentities.saveVerifiedAddress(db, identity.id, standaloneWorkspaceId, email);
          const now = new Date();
          await sessions.expire(db, now);
          return issueSession(db, sessions, subject, new Date(now.getTime() + 8 * 60 * 60 * 1000),
            { id: identity.id, authenticatedAt: loginTime, logoutHint: response.id_token }, now);
        });
        return { session, destination: publishingIdentityDestination(resume) };
      },
    });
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
