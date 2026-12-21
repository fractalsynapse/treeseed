import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import { capabilityGrantWorkflow, type CapabilityGrantPolicy, type CapabilityGrantInput, type ReasonedRevision } from './capability-grant-workflow.ts';

import type { Pool } from 'pg';
import type { Context } from 'cordis';
import { PublishingError } from '../../runtime/src/record-input.ts';
import { namedChoice, namedChoices } from './named-choices.ts';
import type {} from '../../runtime/src/database.ts';

type GrantActor = { id: string; workspaceId: string; capabilities?: readonly string[] };
type Query = Pick<Pool, 'query'>;
export const grantErrors = {
  unavailable: () => new PublishingError(404, 'Record unavailable.'),
  invalid: (message: string) => new PublishingError(422, message),
  conflict: (message: string) => new PublishingError(409, message),
  idempotencyConflict: (message: string) => new PublishingError(409, message),
  pageErrors: { unavailable: () => new PublishingError(404, 'Workspace unavailable.'),
    invalidCursor: () => new PublishingError(422, 'Invalid cursor.') },
};
type ParticipantChoices = { q?: string; cursor?: string; limit?: number; participantId?: string; purpose: 'filter' | 'grant' };
export type CapabilityGrantExtension<Actor extends GrantActor> = CapabilityGrantPolicy<Actor> & {
  invalidChoice?(message: string): Error;
  additionalParticipants?(actor: Actor): ReadonlyMap<string, string>;
  participantLabel?(id: string): string | undefined;
  delegation(db: Query, actor: Actor, teamId: string | null): Promise<{ capabilities: string[] }>;
};

function mountCapabilityGrants(ctx: Context) {
  const { publishingDataAccess: data, publishingDatabase: pool } = ctx;
  const defaults: CapabilityGrantExtension<GrantActor> = {
    ...grantErrors,
    async authorize(db, actor, participant, team, capabilities) {
      const supported = await defaults.delegation(db, actor, team);
      if (!await data.workspaces.participantExists(db, actor.workspaceId, participant) ||
        capabilities.some(capability => !supported.capabilities.includes(capability))) throw grantErrors.unavailable();
    },
    async delegation(_db, actor, team) {
      return { capabilities: !team && actor.capabilities?.includes('authority:admin') ? [...actor.capabilities].sort() : [] };
    },
    async changed() {},
  };
  const policy = ctx.get('capabilityGrantPolicy') as CapabilityGrantExtension<GrantActor> | undefined ?? defaults;
  const workflow = capabilityGrantWorkflow(data.capabilityGrants, policy);
  return {
    unavailable: policy.unavailable,
    participants: (actor: GrantActor, query: ParticipantChoices) =>
      namedChoices(pool, actor, query, ['authority-participants', query.purpose], query.participantId, async () => {
        const rows = await data.workspaces.participantChoices(pool, actor.workspaceId, query.purpose === 'filter');
        const names = new Map(rows.map(row => [row.participant_id, row.display_name]));
        if (query.purpose === 'grant') for (const [id, name] of policy.additionalParticipants?.(actor) ?? []) {
          if (!names.has(id)) names.set(id, name);
        }
        return [...names].flatMap(([id, name]) => {
          const displayName = name ?? policy.participantLabel?.(id);
          return displayName ? [namedChoice(id, displayName, { id, displayName })] : [];
        });
      }, { ...policy.pageErrors, missing: policy.unavailable, invalid: policy.invalidChoice ?? policy.invalid }),
    delegation: (actor: GrantActor, teamId: string | null) => policy.delegation(pool, actor, teamId),
    list: (actor: GrantActor, query: { cursor?: string; limit?: number; participantId?: string }) => workflow.list(pool, actor, query),
    create: (actor: GrantActor, input: CapabilityGrantInput, key: string) => workflow.create(data, pool, actor, input, key),
    revoke: (actor: GrantActor, id: string, input: ReasonedRevision, key: string) => workflow.revoke(data, pool, actor, id, input, key),
  };
}

declare module 'cordis' {
  interface Context { capabilityGrantPolicy: CapabilityGrantExtension<never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingDataAccess', 'publishingDatabase'],
  operations: defineOperations<GrantActor>()(mountCapabilityGrants, {
    listAuthorityParticipantOptions: scope => participantOperation(scope.unavailable, ({ query }, actor) => scope.participants(actor, query as ParticipantChoices)),
    listAuthorityGrants: scope => participantOperation(scope.unavailable, ({ query }, actor) => scope.list(actor, query)),
    getAuthorityDelegationOptions: scope => participantOperation(scope.unavailable, ({ query }, actor) => scope.delegation(actor, query.teamId as string | undefined ?? null)),
    createAuthorityGrant: scope => participantOperation(scope.unavailable, ({ body }, actor, key) => scope.create(actor, body as CapabilityGrantInput, key)),
    revokeAuthorityGrant: scope => participantOperation(scope.unavailable, ({ path, body }, actor, key) => scope.revoke(actor, String(path.grantId), body as ReasonedRevision, key)),
  }),
});
