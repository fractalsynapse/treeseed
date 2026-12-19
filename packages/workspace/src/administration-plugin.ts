import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import type {} from '../../runtime/src/database.ts';
import type { Json } from '../../runtime/src/digest.ts';
import { workspaceAdministration, type WorkspaceAdministrationPolicy, type WorkspaceSettingsInput } from './administration.ts';
import type { BrandSlot } from './branding.ts';

declare module 'cordis' {
  interface Context {
    workspaceAdministrationPolicy: WorkspaceAdministrationPolicy<never, Json, unknown>;
  }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingDataAccess', 'publishingDatabase', 'workspaceAdministrationPolicy'],
  operations: defineOperations<never>()(ctx => ({
    administration: workspaceAdministration<never, Json, unknown>(ctx.publishingDataAccess, ctx.publishingDatabase, ctx.workspaceAdministrationPolicy),
    unavailable: ctx.workspaceAdministrationPolicy.unavailable,
  }), {
    getPublicWorkspaceProfile: ({ administration }) => () => administration.publicProfile(),
    getOrganizationSettings: ({ administration, unavailable }) => participantOperation(unavailable,
      (_input, actor) => administration.read(actor)),
    saveOrganizationSettings: ({ administration, unavailable }) => participantOperation(unavailable,
      ({ body }, actor, key) => administration.save(actor, body as WorkspaceSettingsInput, key)),
    getPublicBrandAsset: ({ administration }) => ({ path }) => administration.readBrand(path.asset as BrandSlot, String(path.digest)),
    saveOrganizationBrandAsset: ({ administration, unavailable }) => participantOperation(unavailable,
      ({ path, query, body }, actor, key) => administration.changeBrand(actor, path.asset as BrandSlot, Number(query.expectedRevision), key, body as Buffer)),
    removeOrganizationBrandAsset: ({ administration, unavailable }) => participantOperation(unavailable,
      ({ path, query }, actor, key) => administration.changeBrand(actor, path.asset as BrandSlot, Number(query.expectedRevision), key)),
  }),
});
