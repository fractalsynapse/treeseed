import { definePlugin } from '../../sdk/src/sdk.ts';
import { standaloneWorkspaceId } from '../../workspace/src/working-groups.ts';
import { publishingOrigin } from '../../runtime/src/config.ts';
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
  return ctx.accountWorkflows.accountSignInChanges<AccountSession>({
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
    async onVerifiedEmail(db, _actor, identity, address) {
      await db.query('UPDATE tree_users SET email=$2 WHERE id=$1', [identity.id, address]);
      const local = await storage.identities.find(db, { issuer, provider: 'local', subject: identity.subject }, standaloneWorkspaceId);
      if (local) await storage.identities.saveVerifiedAddress(db, local.id, standaloneWorkspaceId, address);
    },
    async onUnconfirmedEmail(db, _actor, identity) {
      const local = await storage.identities.find(db, { issuer, provider: 'local', subject: identity.subject }, standaloneWorkspaceId);
      if (local) await storage.identities.clearVerifiedAddress(db, local.id);
    },
  });
}

declare module 'cordis' { interface Context { publishingAccounts: ReturnType<typeof publishingAccounts>; } }

export default definePlugin({
  catalogScoped: true,
  provides: ['publishingAccounts'],
  inject: ['publishingDatabase','browserSessionStorage','identityAccounts','accountWorkflows','installedWorkspaceIdentity','installedIdentityPolicy'],
  migrations: ['./../../../config/postgres/migrations/003_publishing_accounts.sql'],
  apply(ctx) { ctx.provide('publishingAccounts', publishingAccounts(ctx)); },
});
