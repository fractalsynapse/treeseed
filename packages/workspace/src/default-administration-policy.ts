import { definePlugin } from '../../sdk/src/sdk.ts';
import { publishingOrigin } from '../../runtime/src/config.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import { projectWorkspacePresentation } from './presentation.ts';
import { unavailableWorkspaceRecord } from './default-directory-policy.ts';
import type {} from './administration-plugin.ts';
import type { WorkspaceAdministrationPolicy } from './administration.ts';
import type { WorkspaceRecord } from './workspaces.ts';
import type { Pool } from 'pg';

type Actor = { id: string; workspaceId: string; administrator: boolean };
const conflict = (message: string) => new PublishingError(409, message);

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  provides: ['workspaceAdministrationPolicy'],
  inject: ['publishingDataAccess', 'publishingAccess'],
  apply(ctx) {
    const { workspaces } = ctx.publishingDataAccess;
    const origin = publishingOrigin();
    const external = process.env.TREESEED_PUBLIC_READER_ORIGIN;
    const externalReaderOrigin = external ? new URL(external) : undefined;
    async function project(db: Pick<Pool, 'query'>, workspace: WorkspaceRecord) {
      const branding = await workspaces.brandAssets.list(db, workspace.id, (slot, digest) =>
        `/api/v1/public/workspace/brand/${slot}/${digest}`);
      return projectWorkspacePresentation(workspace, { origin, externalReaderOrigin }, { branding }, unavailableWorkspaceRecord);
    }
    const policy: WorkspaceAdministrationPolicy<Actor, Awaited<ReturnType<typeof project>>, unknown> = {
      project, externalReaderOrigin,
      async publicProfile(db, workspace) { return (await project(db, workspace)).profile; },
      authorize(actor, workspace) {
        if (actor.workspaceId !== workspace || !actor.administrator) throw unavailableWorkspaceRecord();
      },
      async settingsSaved(db, actor, workspace) { await workspaces.recordSettingsChange(db, actor.id, workspace); },
      async brandChanged(db, actor, workspace, asset, digest) { await workspaces.recordBrandChange(db, actor.id, workspace, asset, digest); },
      unavailable: unavailableWorkspaceRecord,
      missingInstallation: () => new PublishingError(503, 'The installation workspace is unavailable.'),
      invalid: message => new PublishingError(422, message), conflict, idempotencyConflict: conflict,
    };
    ctx.provide('workspaceAdministrationPolicy', policy);
  },
});
