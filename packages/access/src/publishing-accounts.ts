import { definePlugin } from '../../sdk/src/sdk.ts';
import { standaloneWorkspaceId } from '../../workspace/src/working-groups.ts';
import { publishingOrigin } from '../../runtime/src/config.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { accountSignInMail, accountSignInProvider, hostedAccountSignInMail } from './account-provider.ts';
import { type AccountProblemCode, type AccountSignInChangeReason } from './sign-in-changes.ts';
import type {} from './installed-identity.ts';
import type {} from './browser-sessions.ts';
import type {} from '../../runtime/src/database.ts';

export class AccountRequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: { accountSignInChangeReason: AccountSignInChangeReason };
  readonly headers?: Record<string, string>;

  constructor(status: number, code: AccountProblemCode | 'not_found', message: string,
    details?: { accountSignInChangeReason: AccountSignInChangeReason }, headers?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.headers = headers;
  }
}

export type AccountSession = { sessionIdentityId: string; digest: string };
const missing = () => new AccountRequestError(404, 'not_found', 'The requested account is unavailable.');
const providerUnavailable = () => new AccountRequestError(503, 'unavailable', 'TreeSeed couldn’t reach your sign-in provider. Try again in a moment.');
const recovery = 'use TreeSeed account recovery';

function publishingAccounts(ctx: import('cordis').Context) {
  const config = process.env;
  const origin = publishingOrigin();
  const local = origin.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(origin.hostname);
  const { admin } = ctx.installedWorkspaceIdentity;
  const issuer = ctx.installedIdentityPolicy.issuer.href;
  const storage = ctx.browserSessionStorage;
  const pool = ctx.publishingDatabase;
  async function available(db: import('pg').PoolClient, owner: string, address: string) {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`publishing-email:${address}`]);
    const { rowCount } = await db.query(`SELECT 1 FROM tree_users WHERE id <> $1 AND lower(email) = $2
      UNION ALL SELECT 1 FROM publishing_secondary_emails WHERE owner_id <> $1 AND email = $2 LIMIT 1`, [owner, address]);
    return !rowCount;
  }
  const workflows = ctx.accountWorkflows.accountSignInChanges<AccountSession>({
    pool: ctx.publishingDatabase, accountModel: 'standalone', product: 'TreeSeed',
    provider: accountSignInProvider(admin, ctx.identityAccounts, providerUnavailable, missing),
    send: config.TREESEED_ACCOUNT_SMTP_URL || config.TREESEED_ACCOUNT_MAIL_FROM
      ? hostedAccountSignInMail(config.TREESEED_ACCOUNT_SMTP_URL, config.TREESEED_ACCOUNT_MAIL_FROM, 'TreeSeed', recovery)
      : accountSignInMail(local ? config.TREESEED_ACCOUNT_MAIL_ORIGIN : undefined, 'TreeSeed', recovery),
    secret: config.TREESEED_ACCOUNT_CODE_SECRET,
    problem: (...args) => new AccountRequestError(...args),
    unavailableRecord: missing,
    async resolveAccount(db, actor, lock) {
      const session = await storage.read(db, actor.digest, undefined, lock);
      if (!session || session.principalId !== actor.sessionIdentityId) throw missing();
      if (session.identityId !== session.principalId &&
        (!session.identityId || !await storage.identities.accountSubject(db, session.identityId, session.principalId, issuer, 'local', Boolean(lock)))) {
        throw missing();
      }
      return { id: session.principalId, subject: session.principalId, session: actor.digest, authenticatedAt: session.authenticatedAt };
    },
    secondaryEmails: {
      available: (db, identity, address) => available(db, identity.id, address),
      async owns(db, identity, address) {
        const { rowCount } = await db.query('SELECT 1 FROM publishing_secondary_emails WHERE owner_id=$1 AND email=$2', [identity.id, address]);
        return Boolean(rowCount);
      },
      async save(db, identity, address) {
        if (!await available(db, identity.id, address)) return false;
        const result = await db.query(`INSERT INTO publishing_secondary_emails (owner_id,email) VALUES ($1,$2)
          ON CONFLICT (email) DO UPDATE SET owner_id=EXCLUDED.owner_id WHERE publishing_secondary_emails.owner_id=EXCLUDED.owner_id`, [identity.id, address]);
        return Boolean(result.rowCount);
      },
      async remove(db, identity, address) {
        await db.query('DELETE FROM publishing_secondary_emails WHERE owner_id=$1 AND email=$2', [identity.id, address]);
      },
    },
    async onVerifiedEmail(db, _actor, identity, address, previousPrimary) {
      await db.query('UPDATE tree_users SET email=$2 WHERE id=$1', [identity.id, address]);
      await db.query('DELETE FROM publishing_secondary_emails WHERE owner_id=$1 AND email=$2', [identity.id, address]);
      if (previousPrimary && previousPrimary.toLowerCase() !== address) {
        await db.query('INSERT INTO publishing_secondary_emails (owner_id,email) VALUES ($1,lower($2)) ON CONFLICT DO NOTHING',
          [identity.id, previousPrimary]);
      }
      const local = await storage.identities.find(db, { issuer, provider: 'local', subject: identity.subject }, standaloneWorkspaceId);
      if (local) await storage.identities.saveVerifiedAddress(db, local.id, standaloneWorkspaceId, address);
    },
    async onUnconfirmedEmail(db, _actor, identity) {
      const local = await storage.identities.find(db, { issuer, provider: 'local', subject: identity.subject }, standaloneWorkspaceId);
      if (local) await storage.identities.clearVerifiedAddress(db, local.id);
    },
  });
  return {
    ...workflows,
    async listEmails(actor: AccountSession) {
      const details = await workflows.read(actor);
      const primary = details.email?.toLowerCase();
      const { rows } = await pool.query<{ email: string }>(
        'SELECT email FROM publishing_secondary_emails WHERE owner_id=$1 ORDER BY email', [actor.sessionIdentityId]);
      return {
        primary: primary ?? null,
        primaryVerified: details.emailVerified,
        secondary: rows.map(row => row.email).filter(email => email !== primary),
      };
    },
    async displayName(actor: AccountSession) {
      const { rows: [row] } = await pool.query<{ name: string }>(`SELECT coalesce(u.preferred_display_name, p.display_name, u.email) AS name
        FROM tree_users u LEFT JOIN workspace_participants p ON p.id=u.id AND p.workspace_id=$2 WHERE u.id=$1`,
      [actor.sessionIdentityId, standaloneWorkspaceId]);
      if (!row) throw missing();
      return row.name;
    },
    async updateDisplayName(actor: AccountSession, name: string) {
      await inTransaction(pool, async db => {
        await db.query('UPDATE tree_users SET preferred_display_name=$2 WHERE id=$1', [actor.sessionIdentityId, name]);
        await db.query('UPDATE workspace_participants SET display_name=$3 WHERE id=$1 AND workspace_id=$2',
          [actor.sessionIdentityId, standaloneWorkspaceId, name]);
      });
      return { displayName: name };
    },
  };
}

declare module 'cordis' { interface Context { publishingAccounts: ReturnType<typeof publishingAccounts>; } }

export default definePlugin({
  catalogScoped: true,
  provides: ['publishingAccounts'],
  inject: ['publishingDatabase','browserSessionStorage','identityAccounts','accountWorkflows','installedWorkspaceIdentity','installedIdentityPolicy'],
  migrations: ['./../../../config/postgres/migrations/003_publishing_accounts.sql'],
  appendedMigrations: ['../../../config/postgres/migrations/017_publishing_account_preferences.sql'],
  apply(ctx) { ctx.provide('publishingAccounts', publishingAccounts(ctx)); },
});
