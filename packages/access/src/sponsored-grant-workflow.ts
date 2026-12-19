import type { Pool, PoolClient } from 'pg';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import { pageWorkspaceRecords, type PageErrors } from '../../workspace/src/paging.ts';
import type { ReasonedRevision } from '../../workspace/src/capability-grant-workflow.ts';
import { agentGrantRecords, projectAgentGrant, activeGrantExpiry, normalizeGrantScope, assertGrantRevocable } from './agent-grants.ts';

type Actor = { id: string; workspaceId: string };
export type SponsoredGrantInput = { agentId: string; teamId?: string; targetIds?: string[]; scopes: string[]; expiresAt: string };
type Scope = ReturnType<typeof normalizeGrantScope>;
export type SponsoredGrantPolicy<Principal extends Actor> = {
  authorize(db: PoolClient, actor: Principal, agentId: string, scope: Scope): Promise<void>;
  changed(db: PoolClient, actor: Principal, result: ReturnType<typeof projectAgentGrant>, action: 'created' | 'revoked'): Promise<unknown>;
  pageErrors: PageErrors;
  unavailable(): Error;
  invalid(message: string): Error;
  conflict(message: string): Error;
  idempotencyConflict(message: string): Error;
};

export function sponsoredGrantWorkflow<Principal extends Actor>(policy: SponsoredGrantPolicy<Principal>) {
  async function lock(db: PoolClient, actor: Principal, id: string) {
    const row = await agentGrantRecords.lock(db, actor, id);
    if (!row) throw policy.unavailable();
    return row;
  }
  return {
    list(db: Pick<Pool, 'query'>, actor: Principal, page: { cursor?: string; limit?: number }, now: Date) {
      return pageWorkspaceRecords(db, actor, page, ['agent-grants'], policy.pageErrors, async (after, limit) =>
        (await agentGrantRecords.list(db, actor, after, limit)).map(row => projectAgentGrant(row, now)));
    },
    create(data: Pick<PublishingDataAccess, 'commitIntent'>, pool: Pool, actor: Principal, input: SponsoredGrantInput, key: string, now: Date) {
      const scope = normalizeGrantScope(input);
      return data.commitIntent(pool, {
        workspaceId: actor.workspaceId, actorId: actor.id, operationId: 'createAgentGrant', targetId: input.agentId,
        idempotencyKey: key, normalizedInput: { ...input, ...scope },
      }, {
        authorize: db => policy.authorize(db, actor, input.agentId, scope),
        async execute(db) {
          const expiresAt = activeGrantExpiry(input.expiresAt, now, policy.invalid);
          const row = await agentGrantRecords.issue(db, actor, { agentId: input.agentId, ...scope, expiresAt });
          const result = projectAgentGrant(row, now);
          await policy.changed(db, actor, result, 'created');
          return result;
        },
      }, policy.idempotencyConflict);
    },
    revoke(data: Pick<PublishingDataAccess, 'commitIntent'>, pool: Pool, actor: Principal, id: string, input: ReasonedRevision, key: string, now: Date) {
      const reason = input.reason.trim();
      if (!reason) throw policy.invalid('Enter a reason for the change.');
      return data.commitIntent(pool, {
        workspaceId: actor.workspaceId, actorId: actor.id, operationId: 'revokeAgentGrant', targetId: id, idempotencyKey: key,
        normalizedInput: { ...input, reason },
      }, {
        async authorize(db) { await lock(db, actor, id); },
        async execute(db) {
          assertGrantRevocable(await lock(db, actor, id), input.expectedRevision, now, policy.conflict);
          const row = await agentGrantRecords.revoke(db, actor, id, now, reason);
          const result = projectAgentGrant(row, now);
          await policy.changed(db, actor, result, 'revoked');
          return result;
        },
      }, policy.idempotencyConflict);
    },
  };
}
