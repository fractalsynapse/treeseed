import { definePlugin } from '../../sdk/src/sdk.ts';
import { publishingBrokers } from './default-broker-administration.ts';
import { publishingAccess } from './default-workspace-access.ts';

export default definePlugin({
  catalogScoped: true,
  provides: ['publishingAccess', 'publishingBrokers'],
  inject: ['publishingDatabase', 'publishingWorkingGroups', 'publishingDataAccess', 'installedWorkspaceIdentity', 'installedIdentityPolicy', 'identityConnectionPolicy'],
  apply(ctx) {
    ctx.provide('publishingAccess', publishingAccess(ctx));
    ctx.provide('publishingBrokers', publishingBrokers(ctx));
  },
});
