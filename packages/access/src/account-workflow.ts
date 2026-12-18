import type { Pool, PoolClient } from 'pg';
import type { BrowserSessionStorage } from './browser-sessions.ts';
import type { Confirmation, DirectChange, SignInChange } from './account-provider.ts';
import { accountSignInChanges } from './sign-in-changes.ts';
import type { OperationInput } from '../../runtime/src/operations.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';

export type ProtectedEditor = 'email' | 'password';
type BrowserActor = { kind: string; id: string; sessionIdentityId?: string | null; sessionDigest?: string | null };

export async function resolveBrowserAccount(storage: BrowserSessionStorage, db: Pick<Pool, 'query'>, actor: BrowserActor,
  identityProvider: { issuer: string; provider: string }, unavailable: () => Error, lock = false) {
  if (actor.kind !== 'human' || !actor.sessionIdentityId || !actor.sessionDigest) throw unavailable();
  const identity = await storage.identities.accountSubject(db, actor.sessionIdentityId, actor.id,
    identityProvider.issuer, identityProvider.provider, lock);
  if (!identity) throw unavailable();
  const session = await storage.read(db, actor.sessionDigest, undefined, lock);
  if (!session || session.principalId !== actor.id || session.identityId !== identity.id) throw unavailable();
  return { ...identity, session: actor.sessionDigest, authenticatedAt: session.authenticatedAt };
}

export function startAccountReauthentication(storage: BrowserSessionStorage, pool: Pool, editor: ProtectedEditor, requestKey: string,
  resolve: (db: PoolClient) => ReturnType<typeof resolveBrowserAccount>, conflict: () => Error) {
  return inTransaction(pool, async db => {
    const identity = await resolve(db);
    const intent = await storage.intents.startReauthentication(db, identity, editor, requestKey);
    if (intent.editor !== editor || intent.used_at) throw conflict();
    return { id: intent.id, expiresAt: intent.expires_at.toISOString() };
  });
}

export type AccountOperationScope<Actor extends { sessionIdentityId?: string | null }> = {
  signInChanges: ReturnType<typeof accountSignInChanges<Actor>>;
  reauthenticate(actor: Actor, editor: ProtectedEditor, requestKey: string): Promise<{ expiresAt: string; nextPath: string }>;
  unavailable(): Error;
};

export function accountOperations<Actor extends { sessionIdentityId?: string | null }>() {
  type Scope = AccountOperationScope<Actor>;
  const account = (actor: Actor | null, scope: Scope) => {
    if (!actor) throw scope.unavailable();
    return actor;
  };
  return {
    getAccountSignInDetails: (scope: Scope) => (_: unknown, actor: Actor | null) =>
      scope.signInChanges.read(account(actor, scope)),
    saveAccountSignInDetails: (scope: Scope) => ({ body, header }: OperationInput, actor: Actor | null) =>
      scope.signInChanges.save(account(actor, scope), body as DirectChange, String(header['Idempotency-Key'])),
    reauthenticateAccountSignInDetails: (scope: Scope) => ({ body, header }: OperationInput, actor: Actor | null) =>
      scope.reauthenticate(account(actor, scope), (body as { kind: ProtectedEditor }).kind, String(header['Idempotency-Key'])),
    beginAccountSignInChange: (scope: Scope) => ({ body, header }: OperationInput, actor: Actor | null) =>
      scope.signInChanges.begin(account(actor, scope), body as SignInChange, String(header['Idempotency-Key'])),
    confirmAccountSignInChange: (scope: Scope) => ({ body, header, path }: OperationInput, actor: Actor | null) =>
      scope.signInChanges.confirm(account(actor, scope), String(path.changeId), body as Confirmation, String(header['Idempotency-Key'])),
  };
}
