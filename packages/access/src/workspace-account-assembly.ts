import type { Pool, PoolClient } from 'pg';
import type { Context } from 'cordis';
import type { Json } from '../../runtime/src/digest.ts';
import { definePlugin } from '../../sdk/src/sdk.ts';
import { resolveBrowserAccount, startAccountReauthentication } from './account-workflow.ts';
import { accountSignInMail, accountSignInProvider, hostedAccountSignInMail } from './account-provider.ts';
import { accountSignInChanges } from './sign-in-changes.ts';
import { workspaceSignInSettings } from './sign-in-presentation.ts';
import { identityLinkWorkflow } from './identity-link-workflow.ts';
import { workspaceRecovery, type RecoveryPolicy } from './identity-recovery.ts';
import type { keycloakRealmAdmin } from './keycloak-accounts.ts';
import type {} from '../../runtime/src/database.ts';
import type {} from '../../runtime/src/data-access.ts';

type Actor = { id: string; workspaceId: string; kind: string; capabilities?: readonly string[];
  csrfToken?: string; sessionIdentityId?: string; sessionDigest?: string };
type Account = { identities: { id: string; provider: string }[]; nextPath: string; [key: string]: Json };

export type WorkspaceAccountPolicy<Principal extends Actor> = {
  credential: {
    issuer: string; provider: string; product: string; recoveryText: string; hosted: boolean;
    admin?: ReturnType<typeof keycloakRealmAdmin>; mailOrigin?: string; smtp?: string; from?: string; secret?: string;
    providerUnavailable(): Error;
    reauthenticationConflict(): Error;
    problem: NonNullable<Parameters<typeof accountSignInChanges<Principal>>[0]['problem']>;
  };
  signInPath: string;
  accountPath: string;
  providers: ReadonlySet<string>;
  authorizeSettings(db: Pick<Pool, 'query'>, actor: Principal): Promise<void>;
  settingsConflict(revision: number): Error;
  continuation?: {
    resolve(routeId: string, params: Record<string, string>): string | undefined;
    issue(path: string, cookie: string | undefined, csrf: string | null, key: string): unknown;
  };
  account(db: PoolClient, actor: Principal): Promise<Account>;
  recovery: RecoveryPolicy<Principal>;
  referenceTime?(): Date | undefined;
};

function mountWorkspaceAccount(ctx: Context) {
  const { publishingDataAccess: data, publishingDatabase: pool, browserSessionStorage: storage } = ctx;
  const policy = ctx.workspaceAccountPolicy as WorkspaceAccountPolicy<Actor>;
  const credential = policy.credential;
  const { unavailable, conflict, invalid, idempotencyConflict } = policy.recovery;
  const recovery = workspaceRecovery(data, pool, policy.recovery);
  const now = () => policy.referenceTime?.() ?? new Date();
  const settings = workspaceSignInSettings<Actor>(data, pool, {
    authorize: policy.authorizeSettings, providers: policy.providers, invalid,
    conflict: policy.settingsConflict, idempotencyConflict,
  });
  const link = identityLinkWorkflow(data, storage, pool, {
    account: policy.account, authorizeRecovery: recovery.authorizeProof,
    usable: (provider, verified) => provider === credential.provider || verified.includes(provider),
    signInPath: policy.signInPath, accountPath: policy.accountPath, unavailable, conflict, idempotencyConflict,
  });
  const resolve = (db: Pick<Pool, 'query'>, actor: Actor, lock: boolean) =>
    resolveBrowserAccount(storage, db, actor, credential, unavailable, lock);
  const signInChanges = accountSignInChanges<Actor>({
    pool, product: credential.product, unavailableRecord: unavailable, problem: credential.problem, secret: credential.secret,
    provider: accountSignInProvider(credential.admin, ctx.identityAccounts, credential.providerUnavailable, unavailable),
    send: credential.hosted
      ? hostedAccountSignInMail(credential.smtp, credential.from, credential.product, credential.recoveryText)
      : accountSignInMail(credential.mailOrigin, credential.product, credential.recoveryText),
    resolveAccount: (db, actor, lock) => resolve(db, actor, Boolean(lock)),
    onVerifiedEmail: (db, actor, identity, address) => storage.identities.saveVerifiedAddress(db, identity.id, actor.workspaceId, address),
    onUnconfirmedEmail: (db, _actor, identity) => storage.identities.clearVerifiedAddress(db, identity.id),
  });
  return {
    recovery,
    credentials: {
      signInChanges, unavailable,
      async reauthenticate(actor: Actor, editor: 'email' | 'password', key: string) {
        const intent = await startAccountReauthentication(storage, pool, editor, key, db => resolve(db, actor, true), credential.reauthenticationConflict);
        return { expiresAt: intent.expiresAt, nextPath: `${policy.signInPath}?${new URLSearchParams({ provider: credential.provider, reauthenticate: intent.id })}` };
      },
    },
    settings: {
      unavailable, read: settings.read,
      save: (actor: Actor, input: unknown, key: string) => settings.save(actor, input as Parameters<typeof settings.save>[1], key),
      continuation(routeId: string, params: Record<string, string>, cookie: string | undefined, csrf: string | null, key: string) {
        const path = policy.continuation?.resolve(routeId, params);
        if (!path || !policy.continuation) throw unavailable();
        return policy.continuation.issue(path, cookie, csrf, key);
      },
    },
    links: {
      unavailable, begin: link.begin, unlink: link.unlink,
      recoveryCases: (actor: Actor, query: { cursor?: string; limit?: number }) => recovery.list(actor, query, now()),
      recoveryCase: (actor: Actor, id: string) => recovery.read(actor, id, now()),
      resolveRecovery: (actor: Actor, id: string, input: unknown, key: string) =>
        recovery.resolve(actor, id, input as Parameters<typeof recovery.resolve>[2], key, now()),
    },
  };
}

declare module 'cordis' {
  interface Context {
    workspaceAccountPolicy: WorkspaceAccountPolicy<never>;
    workspaceRecovery: ReturnType<typeof mountWorkspaceAccount>['recovery'];
  }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['workspaceAccountPolicy', 'publishingDataAccess', 'publishingDatabase', 'browserSessionStorage', 'identityAccounts'],
  provides: ['accountOperationScope', 'signInSettingsPolicy', 'identityLinkPolicy', 'workspaceRecovery'],
  apply(ctx) {
    const workflow = mountWorkspaceAccount(ctx);
    ctx.provide('accountOperationScope', workflow.credentials);
    ctx.provide('signInSettingsPolicy', workflow.settings);
    ctx.provide('identityLinkPolicy', workflow.links);
    ctx.provide('workspaceRecovery', workflow.recovery);
  },
});
