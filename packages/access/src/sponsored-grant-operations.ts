import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import { sponsoredGrantWorkflow, type SponsoredGrantInput, type SponsoredGrantPolicy } from './sponsored-grant-workflow.ts';
import type { ReasonedRevision } from '../../workspace/src/capability-grant-workflow.ts';

import type { Context } from 'cordis';
import type { Pool } from 'pg';
import { grantErrors } from '../../workspace/src/capability-grant-operations.ts';
import type { projectAgentGrant } from './agent-grants.ts';
import type {} from '../../runtime/src/database.ts';

type GrantActor = { id: string; workspaceId: string; capabilities?: readonly string[]; teamIds?: readonly string[] };
type PageInput = { cursor?: string; limit?: number };
type GrantView = ReturnType<typeof projectAgentGrant>;
export type SponsoredGrantExtension<Actor extends GrantActor> = SponsoredGrantPolicy<Actor> & {
  referenceTime?(now: Date): Date;
  project?(db: Pool, actor: Actor, grants: GrantView[], now: Date): Promise<unknown[]>;
};

function mountSponsoredGrants(ctx: Context) {
  const { publishingDataAccess: data, publishingDatabase: pool } = ctx;
  const defaults: SponsoredGrantExtension<GrantActor> = {
    ...grantErrors,
    async authorize(_db, actor, _agent, scope) {
      if (!actor.capabilities?.includes('agents:manage') || scope.teamId || scope.targetIds.length ||
        scope.scopes.some(capability => !actor.capabilities?.includes(capability))) throw grantErrors.unavailable();
    },
    async changed() {},
  };
  const policy = ctx.get('sponsoredGrantPolicy') as SponsoredGrantExtension<GrantActor> | undefined ?? defaults;
  const workflow = sponsoredGrantWorkflow(data.sponsoredGrants, policy);
  return {
    unavailable: policy.unavailable,
    referenceTime: (now: Date) => policy.referenceTime?.(now) ?? now,
    async list(actor: GrantActor, query: PageInput, now: Date) {
      const page = await workflow.list(pool, actor, query, now);
      return policy.project ? { ...page, items: await policy.project(pool, actor, page.items, now) } : page;
    },
    create: (actor: GrantActor, input: SponsoredGrantInput, key: string, now: Date) => workflow.create(data, pool, actor, input, key, now),
    revoke: (actor: GrantActor, id: string, input: ReasonedRevision, key: string, now: Date) => workflow.revoke(data, pool, actor, id, input, key, now),
  };
}

declare module 'cordis' {
  interface Context { sponsoredGrantPolicy: SponsoredGrantExtension<never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingDataAccess', 'publishingDatabase'],
  operations: defineOperations<GrantActor>()(mountSponsoredGrants, {
    listAgentGrants: scope => participantOperation(scope.unavailable, ({ query }, actor) => scope.list(actor, query, scope.referenceTime(new Date()))),
    createAgentGrant: scope => participantOperation(scope.unavailable, ({ body }, actor, key) => scope.create(actor, body as SponsoredGrantInput, key, scope.referenceTime(new Date()))),
    revokeAgentGrant: scope => participantOperation(scope.unavailable, ({ path, body }, actor, key) => scope.revoke(actor, String(path.grantId), body as ReasonedRevision, key, scope.referenceTime(new Date()))),
  }),
});
