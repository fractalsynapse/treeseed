import type { Pool, PoolClient } from 'pg';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import { type capabilityGrantStore, type CapabilityGrant } from './capability-grants.ts';
import { pageWorkspaceRecords, type PageErrors } from './paging.ts';

type Actor = { id: string; workspaceId: string };
type Query = Pick<Pool, 'query'>;
export type CapabilityGrantInput = { participantId: string; teamId?: string; capabilities: string[]; reason: string };
export type ReasonedRevision = { expectedRevision: number; reason: string };
export const capabilityGrantView = (row: CapabilityGrant) => ({
  id: row.id, participantId: row.participant_id, teamId: row.team_id, capabilities: row.capabilities,
  revision: row.revision, state: row.revoked_at ? 'revoked' : 'active',
});

export type CapabilityGrantPolicy<Principal extends Actor> = {
  authorize(db: PoolClient, actor: Principal, recipient: string, team: string | null, capabilities: string[]): Promise<void>;
  changed(db: PoolClient, actor: Principal, result: ReturnType<typeof capabilityGrantView>, action: 'created' | 'revoked'): Promise<unknown>;
  unavailable(): Error;
  invalid(message: string): Error;
  conflict(message: string): Error;
  idempotencyConflict(message: string): Error;
  pageErrors: PageErrors;
};

export function capabilityGrantWorkflow<Principal extends Actor>(store: ReturnType<typeof capabilityGrantStore>, policy: CapabilityGrantPolicy<Principal>) {
  function reason(value: string) {
    const clean = value.trim();
    if (!clean) throw policy.invalid('Enter a reason for the change.');
    return clean;
  }
  async function lock(db: Query, workspace: string, id: string) {
    const row = await store.lock(db, workspace, id);
    if (!row) throw policy.unavailable();
    return row;
  }
  return {
    list(db: Query, actor: Principal, query: { participantId?: string; cursor?: string; limit?: number }) {
      return pageWorkspaceRecords(db, actor, query, ['authority', query.participantId ?? null], policy.pageErrors,
        async (after, limit) => (await store.list(db, actor.workspaceId, after, limit, query.participantId)).map(capabilityGrantView));
    },
    create(data: Pick<PublishingDataAccess, 'commitIntent'>, pool: Pool, actor: Principal, input: CapabilityGrantInput, key: string) {
      const team = input.teamId ?? null;
      const rationale = reason(input.reason);
      const capabilities = [...input.capabilities].sort();
      return data.commitIntent(pool, {
        workspaceId: actor.workspaceId, actorId: actor.id, operationId: 'createAuthorityGrant', targetId: input.participantId, idempotencyKey: key,
        normalizedInput: { participantId: input.participantId, teamId: team, capabilities, reason: rationale },
      }, {
        authorize: db => policy.authorize(db, actor, input.participantId, team, capabilities),
        async execute(db) {
          const result = capabilityGrantView(await store.create(db, { workspace: actor.workspaceId, participant: input.participantId,
            team, capabilities, actor: actor.id, reason: rationale }));
          await policy.changed(db, actor, result, 'created');
          return result;
        },
      }, policy.idempotencyConflict);
    },
    revoke(data: Pick<PublishingDataAccess, 'commitIntent'>, pool: Pool, actor: Principal, id: string, input: ReasonedRevision, key: string) {
      const rationale = reason(input.reason);
      return data.commitIntent(pool, {
        workspaceId: actor.workspaceId, actorId: actor.id, operationId: 'revokeAuthorityGrant', targetId: id, idempotencyKey: key,
        normalizedInput: { ...input, reason: rationale },
      }, {
        async authorize(db) { await lock(db, actor.workspaceId, id); },
        async execute(db) {
          const active = await lock(db, actor.workspaceId, id);
          if (active.revision !== input.expectedRevision) throw policy.conflict('This record changed. Reopen it and review the current state.');
          if (active.revoked_at) throw policy.conflict('This authority grant was already revoked.');
          const result = capabilityGrantView(await store.revoke(db, id, actor.id, rationale));
          await policy.changed(db, actor, result, 'revoked');
          return result;
        },
      }, policy.idempotencyConflict);
    },
  };
}
