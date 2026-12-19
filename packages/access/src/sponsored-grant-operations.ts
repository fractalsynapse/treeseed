import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import type { SponsoredGrantInput } from './sponsored-grant-workflow.ts';
import type { ReasonedRevision } from '../../workspace/src/capability-grant-workflow.ts';

type PageInput = { cursor?: string; limit?: number };
export type SponsoredGrantOperations<Actor> = {
  unavailable(): Error;
  referenceTime(now: Date): Date;
  list(actor: Actor, query: PageInput, now: Date): unknown;
  create(actor: Actor, input: SponsoredGrantInput, key: string, now: Date): unknown;
  revoke(actor: Actor, id: string, input: ReasonedRevision, key: string, now: Date): unknown;
};

declare module 'cordis' {
  interface Context { sponsoredGrantPolicy: SponsoredGrantOperations<never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['sponsoredGrantPolicy'],
  operations: defineOperations<never>()(ctx => ctx.sponsoredGrantPolicy, {
    listAgentGrants: scope => participantOperation(scope.unavailable, ({ query }, actor) => scope.list(actor, query, scope.referenceTime(new Date()))),
    createAgentGrant: scope => participantOperation(scope.unavailable, ({ body }, actor, key) => scope.create(actor, body as SponsoredGrantInput, key, scope.referenceTime(new Date()))),
    revokeAgentGrant: scope => participantOperation(scope.unavailable, ({ path, body }, actor, key) => scope.revoke(actor, String(path.grantId), body as ReasonedRevision, key, scope.referenceTime(new Date()))),
  }),
});
