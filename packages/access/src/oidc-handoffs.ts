import type { Pool } from 'pg';
import type { BrowserIdentityProof } from './identity.ts';
import { digestBrowserToken, issueBrowserToken } from './session-tokens.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { definePlugin } from '../../sdk/src/sdk.ts';
import type {} from '../../runtime/src/database.ts';

export function oidcHandoffs(pool: Pool) {
  return function forScope<Payload extends object>(scope: string) {
    return {
      async issue({ state, verifier, nonce }: BrowserIdentityProof, payload: Payload) {
        const browserToken = issueBrowserToken();
        await inTransaction(pool, async db => {
          await db.query('DELETE FROM oidc_handoffs WHERE scope = $1 AND expires_at <= now()', [scope]);
          await db.query(`INSERT INTO oidc_handoffs (scope, state, browser_digest, verifier, nonce, payload)
            VALUES ($1,$2,$3,$4,$5,$6)`, [scope, state, digestBrowserToken(browserToken), verifier, nonce, JSON.stringify(payload)]);
        });
        return browserToken;
      },
      async consume(state: string, browserToken: string) {
        const { rows: [handoff] } = await pool.query<BrowserIdentityProof & { payload: Payload; issuedAt: Date }>(`
          DELETE FROM oidc_handoffs WHERE scope = $1 AND state = $2 AND browser_digest = $3 AND expires_at > now()
          RETURNING state, verifier, nonce, payload, issued_at AS "issuedAt"`, [scope, state, digestBrowserToken(browserToken)]);
        return handoff;
      },
    };
  };
}

export type OidcHandoffs = ReturnType<typeof oidcHandoffs>;

declare module 'cordis' {
  interface Context { oidcHandoffs: OidcHandoffs }
}

export default definePlugin({
  inject: ['publishingDatabase'],
  provides: ['oidcHandoffs'],
  migrations: ['./../../../config/postgres/migrations/009_oidc_handoffs.sql'],
  apply(ctx) { ctx.provide('oidcHandoffs', oidcHandoffs(ctx.publishingDatabase)); },
});
