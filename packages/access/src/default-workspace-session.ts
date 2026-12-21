import { definePlugin } from '../../sdk/src/sdk.ts';
import { readParticipantAccount, type WorkspaceSessionPolicy } from './workspace-account.ts';
import { accessUnavailable, type PublishingPrincipal } from './default-workspace-access.ts';

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  provides: ['workspaceSessionPolicy'],
  inject: ['publishingDataAccess', 'publishingAccess'],
  apply(ctx) {
    const policy: WorkspaceSessionPolicy<PublishingPrincipal & { capabilities: string[] }, Awaited<ReturnType<typeof readParticipantAccount>>> = {
      unavailable: accessUnavailable,
      account(db, actor) {
        return readParticipantAccount(ctx.publishingDataAccess.identities, db, actor, {
          displayName: actor.email, identityLabels: async () => new Map([['local', 'TreeSeed']]),
          nextPath: '/work', unavailable: accessUnavailable,
        });
      },
      async identityFields() { return {}; },
      async details() { return {}; },
    };
    ctx.provide('workspaceSessionPolicy', policy);
  },
});
