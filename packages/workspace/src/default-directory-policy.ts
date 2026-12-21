import { definePlugin } from '../../sdk/src/sdk.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import type { WorkspaceGroup } from './directory.ts';

export const unavailableWorkspaceRecord = () => new PublishingError(404, 'Record unavailable.');
export const workspacePageErrors = {
  unavailable: unavailableWorkspaceRecord,
  invalidCursor: () => new PublishingError(400, 'This page link does not match the current filters.'),
};

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  inject: ['publishingAccess'],
  provides: ['workspaceDirectoryPolicy'],
  apply(ctx) {
    ctx.provide('workspaceDirectoryPolicy', {
      authority: {
        permitted: (actor: { teamIds: readonly string[] }) => actor.teamIds,
        project: (group: WorkspaceGroup) => ({ ...group, path: `/work/groups/${encodeURIComponent(group.id)}` }),
        unavailable: unavailableWorkspaceRecord,
      },
      errors: workspacePageErrors,
    });
  },
});
