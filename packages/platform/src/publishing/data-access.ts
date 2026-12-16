import { definePlugin } from '../sdk.ts';
import { documentVersions, type DocumentVersions } from '../documents.ts';
import { releaseService, type ReleaseService } from './release-service.ts';
import * as workspaces from './workspaces.ts';
import * as xml from '../xml/snapshots.ts';
import * as exports from './export.ts';
import * as reader from './reader.ts';
import { publishingRelations } from './relations.ts';
import { readPublishedMarkdown } from './releases.ts';
import { commitIntent } from '../idempotency.ts';
import * as archive from './archive.ts';
export type { PublicReaderMode, WorkspaceRecord } from './workspaces.ts';

export function publishingDataAccess(versions: DocumentVersions = documentVersions, releases: ReleaseService = releaseService) {
  return { versions, releases, workspaces, xml, exports, reader: { ...reader, readPublishedMarkdown },
    relations: publishingRelations, commitIntent, archive };
}

export type PublishingDataAccess = ReturnType<typeof publishingDataAccess>;

declare module 'cordis' {
  interface Context {
    publishingDataAccess: PublishingDataAccess;
  }
}

export default definePlugin({
  mount(ctx) {
    ctx.provide('publishingDataAccess', publishingDataAccess(ctx.publishingDocumentVersions, ctx.publishingReleaseService));
  },
});
