import type { PoolClient } from 'pg';
import { participantIdentities } from './participant-identities.ts';
import { accountIntents } from './account-intents.ts';
import { definePlugin } from '../../sdk/src/sdk.ts';

type Database = Pick<PoolClient, 'query'>;
export type BrowserSession = {
  principalId: string;
  expiresAt: Date;
  identityId: string | null;
  logoutHint: string | null;
  authenticatedAt: Date | null;
};
type NewSession = Pick<BrowserSession, 'principalId' | 'expiresAt'> & Partial<Omit<BrowserSession, 'principalId' | 'expiresAt'>>;

export function browserSessionStorage() {
  const columns = 'principal_id AS "principalId", expires_at AS "expiresAt", identity_id AS "identityId", oidc_logout_hint AS "logoutHint", authenticated_at AS "authenticatedAt"';
  return {
    identities: participantIdentities,
    intents: accountIntents,
    async insert(db: Database, digest: string, session: NewSession) {
      await db.query(`INSERT INTO browser_sessions (identifier_digest, principal_id, expires_at, identity_id, oidc_logout_hint, authenticated_at)
        VALUES ($1, $2, $3, $4, $5, $6)`, [digest, session.principalId, session.expiresAt, session.identityId ?? null,
        session.logoutHint ?? null, session.authenticatedAt ?? null]);
    },
    async read(db: Database, digest: string, now?: Date, lock = false) {
      const { rows } = await db.query<BrowserSession>(`SELECT ${columns} FROM browser_sessions
        WHERE identifier_digest = $1 AND expires_at > COALESCE($2, clock_timestamp()) ${lock ? 'FOR SHARE' : ''}`, [digest, now]);
      return rows[0];
    },
    async rotate(db: Database, digest: string, identity: string, nextDigest: string, authenticatedAt: Date, logoutHint: string, now: Date) {
      const { rows } = await db.query<{ expiresAt: Date }>(`UPDATE browser_sessions
        SET identifier_digest = $3, authenticated_at = $4, oidc_logout_hint = $5
        WHERE identifier_digest = $1 AND identity_id = $2 AND expires_at > $6 RETURNING expires_at AS "expiresAt"`,
      [digest, identity, nextDigest, authenticatedAt, logoutHint, now]);
      return rows[0];
    },
    async updateLogoutHint(db: Database, digest: string, hint: string, now: Date) {
      await db.query('UPDATE browser_sessions SET oidc_logout_hint = $2 WHERE identifier_digest = $1 AND expires_at > $3', [digest, hint, now]);
    },
    async revoke(db: Database, digest: string) {
      await db.query('DELETE FROM browser_sessions WHERE identifier_digest = $1', [digest]);
    },
    async revokeIdentity(db: Database, identity: string) {
      await db.query('DELETE FROM browser_sessions WHERE identity_id = $1', [identity]);
    },
    async expire(db: Database, now: Date) {
      await db.query('DELETE FROM browser_sessions WHERE expires_at <= $1', [now]);
    },
  };
}

export type BrowserSessionStorage = ReturnType<typeof browserSessionStorage>;

declare module 'cordis' {
  interface Context {
    browserSessionStorage: BrowserSessionStorage;
  }
}

export default definePlugin({
  provides: ['browserSessionStorage'],
  apply(ctx) {
    ctx.provide('browserSessionStorage', browserSessionStorage());
  },
});
