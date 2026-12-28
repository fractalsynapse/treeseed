import type {} from '../../knowledge/src/document-versions.ts';
import { randomUUID } from 'node:crypto';
import { definePlugin } from '../../sdk/src/sdk.ts';
import { publishingOrigin } from '../../runtime/src/config.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import { standaloneWorkspaceId as workspaceId } from '../../workspace/src/working-groups.ts';
import { knowledgeFileLimits } from '../../knowledge/src/xml/read.ts';
import { publishingXmlFormat } from '../../knowledge/src/xml/transfer-format.ts';
import type { HistoricalKnowledgePolicy } from '../../knowledge/src/xml/historical-workflow.ts';
import type {} from '../../knowledge/src/xml/historical-plugin.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { capturePublishingArchive } from './publishing-archive.ts';
import { requirePublishingAdministrator } from './publishing-transfers.ts';

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  inject: ['publishingExportStorage', 'publishingDocumentVersions', 'publishingReleaseService'],
  provides: ['historicalKnowledgePolicy'],
  prepareRequires: ['publishingDataAccess'],
  async prepare(db, ctx) {
    const { xml } = ctx.publishingDataAccess;
    // Older standalone jobs used an owner instead of a series. Finished downloads keep their original IDs.
    const { rowCount } = await db.query(`SELECT 1 FROM knowledge_xml_backup_jobs
      WHERE workspace_id=$1 AND series_id IS NULL AND state IN ('creating','queued') LIMIT 1`, [workspaceId]);
    if (!rowCount) return;
    const found = await xml.findSeriesByProfile(db, workspaceId, 'historical_knowledge');
    const id = found?.id ?? randomUUID();
    if (!found) await xml.insertSeries(db, { id, workspace_id: workspaceId, profile: 'historical_knowledge',
      audience: 'authenticated', scope: { mode: 'entire_workspace' }, owner_id: null, owner_kind: null });
    await db.query(`UPDATE knowledge_xml_backup_jobs SET series_id=$2, owner_id=NULL
      WHERE workspace_id=$1 AND series_id IS NULL AND state IN ('creating','queued')`, [workspaceId, id]);
  },
  apply(ctx) {
    const origin = publishingOrigin();
    const policy: HistoricalKnowledgePolicy<Actor> & { workspaceId: string } = {
      workspaceId, origin, base: '/work/transfers', format: publishingXmlFormat,
      authorize: requirePublishingAdministrator, canRead: actor => actor.administrator,
      unavailable: () => new PublishingError(404, 'Backup unavailable.'),
      idempotencyConflict: message => new PublishingError(409, message),
      publicTemplateSnapshots: async () => [],
      archive: {
        sourceName: 'TreeSeed installation',
        stableUrl: new URL('/work/transfers?latest=backup', origin).href,
        exactUrl: id => new URL(`/work/transfers?download=${id}`, origin).href,
        snapshotId: randomUUID,
        maximumBytes: knowledgeFileLimits.archive,
        async capture(db) {
          const { archive: records, blobs } = await capturePublishingArchive(db, ctx.publishingExportStorage.archive, ctx.publishingDocumentVersions, ctx.publishingReleaseService);
          return { records, blobs };
        },
        saved: (db, snapshot) => db.query(`INSERT INTO tree_transfer_exports (id, group_id, profile, owner_id, created_at, sha256, bytes)
          VALUES ($1,NULL,'historical_knowledge','workspace-backup',$2,$3,$4)`,
        [snapshot.id, snapshot.snapshot_at, snapshot.sha256, snapshot.bytes]),
      },
    };
    ctx.provide('historicalKnowledgePolicy', policy);
  },
});
