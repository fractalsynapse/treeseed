import type { Pool, PoolClient } from 'pg';
import type { Json } from '../../runtime/src/digest.ts';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import type { BrowserSessionStorage } from './browser-sessions.ts';

type Participant = { id: string; workspaceId: string; csrfToken?: string };
type LinkedIdentity = { id: string; provider: string };
export type IdentityLinkWorkflowPolicy<Actor, Provider, Account> = {
  account(db: PoolClient, actor: Actor): Promise<Account>;
  authorizeRecovery(db: PoolClient, actor: Actor, id: string, provider: Provider): Promise<void>;
  usable(provider: string, verified: readonly string[]): boolean;
  signInPath: string;
  accountPath: string;
  unavailable(): Error;
  conflict(message: string): Error;
  idempotencyConflict(message: string): Error;
};

export function identityLinkWorkflow<Actor extends Participant, Provider extends string,
  Account extends { identities: LinkedIdentity[]; nextPath: string; [key: string]: Json }>(
  data: Pick<PublishingDataAccess, 'commitIntent' | 'identities' | 'accountIntents' | 'identityConnections'>,
  sessions: BrowserSessionStorage, pool: Pool, policy: IdentityLinkWorkflowPolicy<Actor, Provider, Account>,
) {
  return {
    async begin(actor: Actor, provider: Provider, key: string, recoveryId?: string) {
      if (!actor.csrfToken) throw policy.unavailable();
      const sessionProof = actor.csrfToken;
      return data.commitIntent(pool, {
        workspaceId: actor.workspaceId, actorId: actor.id, operationId: recoveryId ? 'beginIdentityRecoveryProof' : 'beginIdentityLink',
        targetId: recoveryId ?? provider, idempotencyKey: key, normalizedInput: { provider, browserProof: sessionProof },
      }, {
        async authorize(db) {
          if (recoveryId) return policy.authorizeRecovery(db, actor, recoveryId, provider);
          const account = await policy.account(db, actor);
          if (account.identities.some(identity => identity.provider === provider)) throw policy.conflict('This provider is already connected.');
        },
        async execute(db) {
          const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
          const id = await data.accountIntents.createLink(db, { participantId: actor.id, provider, sessionProof, expiresAt, recoveryId });
          return { expiresAt: expiresAt.toISOString(), nextPath: `${policy.signInPath}?${new URLSearchParams({ provider, link: id })}` };
        },
      }, policy.idempotencyConflict);
    },
    unlink(actor: Actor, id: string, key: string) {
      return data.commitIntent<Account>(pool, {
        workspaceId: actor.workspaceId, actorId: actor.id, operationId: 'unlinkIdentity', targetId: id,
        idempotencyKey: key, normalizedInput: {},
      }, {
        async authorize(db) {
          await data.identities.lockLinks(db, actor.id);
          if (!await data.identities.owned(db, id, actor.id)) throw policy.unavailable();
        },
        async execute(db) {
          const account = await policy.account(db, actor);
          if (!account.identities.some(identity => identity.id === id)) return account;
          const remaining = account.identities.filter(identity => identity.id !== id);
          const verified = await data.identityConnections.lockVerifiedProviders(db, actor.workspaceId);
          if (!remaining.some(({ provider }) => policy.usable(provider, verified))) throw policy.conflict('Keep at least one usable sign-in method.');
          await data.identities.revoke(db, id);
          await sessions.revokeIdentity(db, id);
          return { ...await policy.account(db, actor), nextPath: policy.accountPath };
        },
      }, policy.idempotencyConflict);
    },
  };
}

export function completeIdentityLink(identities: PublishingDataAccess['identities'], pool: Pool,
  binding: Parameters<PublishingDataAccess['identities']['insert']>[1]) {
  return inTransaction(pool, async db => {
    await identities.lockLinks(db, binding.participantId);
    return Boolean(await identities.insert(db, binding, 'relink'));
  }).catch((failure: unknown) => {
    if ((failure as { code?: string })?.code === '23505') return false;
    throw failure;
  });
}
