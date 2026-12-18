import { definePlugin } from '../../sdk/src/sdk.ts';
import { type DocumentVersions } from '../../knowledge/src/documents.ts';
import { type ReleaseService } from '../../publication/src/release-service.ts';
import * as workspaces from '../../workspace/src/workspaces.ts';
import * as paging from '../../workspace/src/paging.ts';
import * as identityRestore from '../../access/src/identity-restore.ts';
import * as xml from '../../knowledge/src/xml/snapshots.ts';
import * as exports from '../../publication/src/export.ts';
import * as reader from '../../publication/src/public-reader.ts';
import { readProjection } from './read-projections.ts';
import { importPublicRelease, readPublishedMarkdown } from '../../publication/src/releases.ts';
import { commitIntent } from './idempotency.ts';
import * as archive from '../../knowledge/src/archive.ts';
export type { PublicReaderMode, WorkspaceRecord } from '../../workspace/src/workspaces.ts';

export function publishingDataAccess(versions: DocumentVersions, releases: ReleaseService) {
  return { versions, releases, workspaces: { ...workspaces, ...paging }, xml, exports, reader: { ...reader, readPublishedMarkdown },
    readProjection, importPublicRelease, commitIntent, archive, identityRestore };
}

export type PublishingDataAccess = ReturnType<typeof publishingDataAccess>;

declare module 'cordis' {
  interface Context {
    publishingDataAccess: PublishingDataAccess;
  }
}

export default definePlugin({
  provides: ['publishingDataAccess'],
  inject: ['publishingDocumentVersions','publishingReleaseService'],
  apply(ctx) {
    ctx.provide('publishingDataAccess', publishingDataAccess(ctx.publishingDocumentVersions, ctx.publishingReleaseService));
  },
});
