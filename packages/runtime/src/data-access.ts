import { invitationQueue } from '../../access/src/invitation-queue.ts';
import { definePlugin } from '../../sdk/src/sdk.ts';
import { type DocumentVersions } from '../../knowledge/src/documents.ts';
import { type ReleaseService } from '../../publication/src/release-service.ts';
import * as workspaces from '../../workspace/src/workspaces.ts';
import { workspaceBrandAssets } from '../../workspace/src/branding.ts';
import { participantIdentities } from '../../access/src/participant-identities.ts';
import { agentGrantRecords } from '../../access/src/agent-grants.ts';
import { accountIntents } from '../../access/src/account-intents.ts';
import { identityConnections } from '../../access/src/identity-connections.ts';
import { namedChoices } from '../../workspace/src/named-choices.ts';
import { saveSignInPresentation } from '../../access/src/sign-in-presentation.ts';
import { findWorkspaceParticipant, participantChoices, participantExists } from '../../workspace/src/directory.ts';
import type { WorkingGroups } from '../../workspace/src/working-groups.ts';
import * as notices from '../../workspace/src/notice-feed.ts';
import * as paging from '../../workspace/src/paging.ts';
import * as identityRestore from '../../access/src/identity-restore.ts';
import * as xml from '../../knowledge/src/xml/snapshots.ts';
import * as exports from '../../publication/src/export.ts';
import * as reader from '../../publication/src/public-reader.ts';
import { readProjection } from './read-projections.ts';
import { importPublicRelease, readPublishedMarkdown } from '../../publication/src/releases.ts';
import { commitIntent } from './idempotency.ts';
import * as workspaceBackups from '../../knowledge/src/xml/workspace-backups.ts';
import { historicalWorkspaceRestore } from '../../knowledge/src/xml/historical-restore.ts';
import * as archive from '../../knowledge/src/archive.ts';
import { capabilityGrantStore } from '../../workspace/src/capability-grants.ts';
import { xmlImports, xmlRestorations } from '../../knowledge/src/xml/import-records.ts';
import { workspaceProjectReads } from '../../workspace/src/project-reader.ts';
import { documentDraftTasks } from '../../knowledge/src/draft-tasks.ts';
export type { PublicReaderMode, WorkspaceRecord } from '../../workspace/src/workspaces.ts';

export function publishingDataAccess(versions: DocumentVersions, releases: ReleaseService, groups: WorkingGroups) {
  return { versions, releases, projects: workspaceProjectReads, workspaces: { ...workspaces, ...paging, findWorkspaceParticipant, participantChoices, participantExists,
    persistedWorkspaceDirectory: groups.directory, saveWorkspaceGroup: groups.save, namedChoices, saveSignInPresentation,
    brandAssets: workspaceBrandAssets('organization_brand_assets') }, notices, xml, exports, reader: { ...reader, readPublishedMarkdown },
    workspaceBackups, identities: participantIdentities, accountIntents, identityConnections, readProjection, importPublicRelease, commitIntent, archive, identityRestore, documentDraftTasks,
    capabilityGrants: capabilityGrantStore(), sponsoredGrants: agentGrantRecords, invitationQueue, historicalWorkspaceRestore, xmlImports, xmlRestorations };
}

export type PublishingDataAccess = ReturnType<typeof publishingDataAccess>;

declare module 'cordis' {
  interface Context {
    publishingDataAccess: PublishingDataAccess;
  }
}

export default definePlugin({
  provides: ['publishingDataAccess'],
  inject: ['publishingDocumentVersions','publishingReleaseService','publishingWorkingGroups'],
  apply(ctx) {
    ctx.provide('publishingDataAccess', publishingDataAccess(ctx.publishingDocumentVersions, ctx.publishingReleaseService, ctx.publishingWorkingGroups));
  },
});
