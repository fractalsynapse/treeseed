import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import type { CapabilityGrantInput, ReasonedRevision } from './capability-grant-workflow.ts';

type PageInput = { cursor?: string; limit?: number };
type ParticipantChoices = { q?: string; cursor?: string; limit?: number; participantId?: string; purpose: 'filter' | 'grant' };
export type CapabilityGrantOperations<Actor> = {
  unavailable(): Error;
  participants(actor: Actor, query: ParticipantChoices): unknown;
  delegation(actor: Actor, teamId: string | null): unknown;
  list(actor: Actor, query: PageInput & { participantId?: string }): unknown;
  create(actor: Actor, input: CapabilityGrantInput, key: string): unknown;
  revoke(actor: Actor, id: string, input: ReasonedRevision, key: string): unknown;
};

declare module 'cordis' {
  interface Context { capabilityGrantPolicy: CapabilityGrantOperations<never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['capabilityGrantPolicy'],
  operations: defineOperations<never>()(ctx => ctx.capabilityGrantPolicy, {
    listAuthorityParticipantOptions: scope => participantOperation(scope.unavailable, ({ query }, actor) => scope.participants(actor, query as ParticipantChoices)),
    listAuthorityGrants: scope => participantOperation(scope.unavailable, ({ query }, actor) => scope.list(actor, query)),
    getAuthorityDelegationOptions: scope => participantOperation(scope.unavailable, ({ query }, actor) => scope.delegation(actor, query.teamId as string | undefined ?? null)),
    createAuthorityGrant: scope => participantOperation(scope.unavailable, ({ body }, actor, key) => scope.create(actor, body as CapabilityGrantInput, key)),
    revokeAuthorityGrant: scope => participantOperation(scope.unavailable, ({ path, body }, actor, key) => scope.revoke(actor, String(path.grantId), body as ReasonedRevision, key)),
  }),
});
