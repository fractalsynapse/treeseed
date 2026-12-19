import type { Pool, PoolClient } from 'pg';
import type { participantIdentities } from './participant-identities.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';

type AccountActor = { id: string; capabilities: string[]; sessionIdentityId?: string };
type AccountLabels = {
  displayName: string | undefined;
  identityLabels(): Promise<ReadonlyMap<string, string>>;
  nextPath: string;
  unavailable(): Error;
};

export async function readParticipantAccount(
  identities: Pick<typeof participantIdentities, 'list'>, db: Pick<PoolClient, 'query'>, actor: AccountActor, labels: AccountLabels,
) {
  const { displayName } = labels;
  if (!displayName) throw labels.unavailable();
  const linked = await identities.list(db, actor.id);
  const providers = await labels.identityLabels();
  return {
    participantId: actor.id,
    displayName,
    capabilities: actor.capabilities,
    identities: linked.map(({ id, provider, linked_at }) => ({
      id, provider, label: providers.get(provider) ?? provider, linkedAt: linked_at.toISOString(),
    })),
    nextPath: labels.nextPath,
  };
}

type Account = Awaited<ReturnType<typeof readParticipantAccount>>;
type Identity = Account['identities'][number];
export type WorkspaceSessionProjection<Projection extends Account, Details extends object, IdentityFields extends object> =
  Omit<Projection, 'identities'> & { identities: (Identity & IdentityFields)[]; sessionIdentityId?: string } & Details;

export type WorkspaceSessionPolicy<Actor extends AccountActor, Projection extends Account,
  Details extends object = object, IdentityFields extends object = object> = {
  unavailable(): Error;
  account(db: PoolClient, actor: Actor): Promise<Projection>;
  identityFields(db: PoolClient, actor: Actor, identity: Identity): Promise<IdentityFields>;
  details(db: PoolClient, actor: Actor, account: Projection): Promise<Details>;
};

export function readWorkspaceSession<Actor extends AccountActor, Projection extends Account, Details extends object, IdentityFields extends object>(
  pool: Pool, actor: Actor, policy: WorkspaceSessionPolicy<Actor, Projection, Details, IdentityFields>,
): Promise<WorkspaceSessionProjection<Projection, Details, IdentityFields>> {
  return inTransaction(pool, async db => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const account = await policy.account(db, actor);
    const active = account.identities.find(({ id }) => id === actor.sessionIdentityId);
    const identities = await Promise.all(account.identities.map(async identity => ({
      ...identity, ...await policy.identityFields(db, actor, identity),
    })));
    return { ...account, identities, ...(active && { sessionIdentityId: active.id }), ...await policy.details(db, actor, account) };
  });
}
