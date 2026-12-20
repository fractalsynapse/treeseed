import type { PoolClient } from 'pg';
import type { PublishingDataAccess } from '../../../runtime/src/data-access.ts';
import type { ArchiveRelation, ArchiveStorageRow } from '../archive.ts';
import type { BackupRecipe, HistoricalFiles } from './archive-files.ts';
import { archivedRecipe } from './historical-validation.ts';
import { archiveRestore, isArchiveDataError } from './review.ts';

type RestoreServices = Pick<PublishingDataAccess, 'archive' | 'workspaces' | 'xml' | 'identityRestore' | 'workspaceBackups' | 'xmlRestorations'>;

export type HistoricalArchive = {
  backupId: string; seriesId: string; snapshotId: string; workspaceId: string;
  requestedAt: string; asOf: string; sha256: string; counts: { kind: string; count: number }[];
  tables: Record<string, ArchiveStorageRow[]>; recipe: BackupRecipe;
};

type RestorePolicy = {
  inventory: readonly ArchiveRelation[];
  externalReader: boolean;
  conflict(message: string): Error;
  invalid(message?: string): Error;
  canBind(archive: HistoricalArchive, administrator: string): boolean;
  handlesRelation?(relation: ArchiveRelation): boolean;
  prepareRelation?(db: PoolClient, relation: ArchiveRelation, data: RestoreRows): Promise<RestoreRows>;
  recordEvidence?(db: PoolClient, relation: ArchiveRelation, rows: ArchiveStorageRow[]): Promise<void>;
  finalizeRecords?(db: PoolClient, archive: HistoricalArchive, jsonColumns: (name: string) => ReadonlySet<string>): Promise<void>;
  extensionSequences?: readonly { relation: ArchiveRelation; column: string }[];
};
type RestoreRows = { rows: ArchiveStorageRow[]; columns: string[]; overriding?: boolean };

export function historicalWorkspaceRestore(publishing: RestoreServices, workspace: string, policy: RestorePolicy) {
  const inventory = policy.inventory;
  const records = inventory.filter(relation => relation.resource !== 'workspace' && !policy.handlesRelation?.(relation));
  const resource = (name: ArchiveRelation['resource']) => inventory.find(relation => relation.resource === name);
  const resourceRows = (archive: HistoricalArchive, name: ArchiveRelation['resource']) => archive.tables[resource(name)?.name ?? ''] ?? [];

  async function assertEmpty(db: PoolClient) {
    if (await publishing.workspaces.countWorkspaces(db) !== '1') {
      throw policy.conflict('Restore requires an empty single-workspace installation.');
    }
    const found = await publishing.archive.archiveHasRows(db, records.map(relation => ({ ...relation,
      predicate: relation.resource === 'identityConnection' ? 'configured' : relation.resource === 'xmlImport' ? 'recorded' : undefined,
    })));
    const installed = await publishing.workspaces.installedWorkspace(db);
    if (found || installed?.id !== workspace) throw policy.conflict('A restore needs a destination without existing workspace records.');
  }

  async function writeRecords(name: string, write: () => Promise<void>) {
    try {
      await write();
    } catch (error) {
      if (isArchiveDataError(error)) {
        const constraint = 'constraint' in error && typeof error.constraint === 'string' ? ` (${error.constraint})` : '';
        throw policy.invalid(`The archived ${name.replaceAll('_', ' ')} cannot be restored${constraint}.`);
      }
      throw error;
    }
  }

  async function applyRows(db: PoolClient, archive: HistoricalArchive) {
    const jsonColumns = await publishing.archive.readArchiveJsonColumns(db, inventory);
    const structured = (name: string) => new Set(jsonColumns.filter(column => column.table_name === name).map(column => column.column_name));
    const source = resourceRows(archive, 'workspace')[0];
    await publishing.identityRestore.clearUnconfiguredConnections(db, workspace);
    const reader = source.public_reader_mode === 'external' && !policy.externalReader ? 'built_in' : source.public_reader_mode;
    await publishing.workspaces.restoreWorkspace(db, workspace, source.name, reader, source.revision);

    for (const relation of records) {
      let data: RestoreRows = {
        rows: (archive.tables[relation.name] ?? []).map(row => relation.columns.includes('workspace_id') ? { ...row, workspace_id: workspace } : row),
        columns: relation.columns,
      };
      if (relation.resource) data = publishing.identityRestore.detachArchivedIdentityRows(relation.resource, data.rows, data.columns);
      if (relation.resource === 'xmlSeries') data.rows = data.rows.map(row => ({ ...row, head_id: null }));
      if (relation.resource === 'xmlImport') {
        data.columns = [...data.columns, 'owner_digest', 'review', 'expires_at'];
        data.rows = data.rows.map(row => ({ ...row, owner_digest: 'restore-detached', review: '{}', expires_at: '1970-01-01T00:00:00Z' }));
      }
      if (relation.resource === 'release') {
        await writeRecords('publication_previews', () =>
          publishing.archive.stageRestoredPublicationPreviews(db, workspace, data.rows.map(row => row.preview_id)));
        data.overriding = true;
      }
      data = await policy.prepareRelation?.(db, relation, data) ?? data;
      const fields = data.columns.filter(column => !relation.supplement?.fields.includes(column));
      await writeRecords(relation.name, async () => {
        await publishing.archive.insertArchiveRows(db, relation, fields, data.rows, structured(relation.name), data.overriding);
        await policy.recordEvidence?.(db, relation, data.rows);
      });
    }
    await policy.finalizeRecords?.(db, archive, structured);
    for (const series of resourceRows(archive, 'xmlSeries')) {
      if (series.head_id) await publishing.xml.setSnapshotHead(db, series.id!, series.head_id);
    }
  }

  type RestoreInput = {
    importId: string; mode: 'recovery' | 'test_copy'; administratorId: string;
    verification: { provider: string; issuer: string; subject: string; email: string };
  };
  const workflow = archiveRestore({
    check: assertEmpty,
    write: applyRows,
    async retain(db, archive, { files, input }: { files: HistoricalFiles; input: RestoreInput }) {
      const identity = await publishing.identityRestore.bindRestoredIdentity(db, {
        workspaceId: workspace, participantId: input.administratorId, ...input.verification,
      });
      await publishing.xmlRestorations.record(db, {
        workspace, source: archive.workspaceId, importId: input.importId, administrator: input.administratorId, mode: input.mode, identity,
      });
      const release = resource('release');
      if (release) await publishing.archive.advanceArchiveSequence(db, release, 'publication_sequence');
      for (const { relation, column } of policy.extensionSequences ?? []) await publishing.archive.advanceArchiveSequence(db, relation, column);

      const recipes = new Map(resourceRows(archive, 'xmlBackupRecipe').map(row => [row.snapshot_id, archivedRecipe(row, policy.invalid)]));
      await publishing.workspaceBackups.restoreBackupArtifacts(db, files, {
        markdown: resourceRows(archive, 'markdownExport').map(row => ({ id: row.id!, sha256: JSON.parse(row.receipt!).sha256 })),
        xml: resourceRows(archive, 'xmlSnapshot').map(row => ({ id: row.id!, sha256: row.sha256!, recipe: recipes.get(row.id) })),
        backup: { id: archive.snapshotId, workspace_id: workspace, series_id: archive.seriesId,
          snapshot_at: new Date(archive.asOf), content_digest: archive.recipe.prefixDigest, sha256: archive.sha256, counts: archive.counts, pins: [] },
        recipe: archive.recipe, job: { id: archive.backupId, requestedAt: archive.requestedAt, startedAt: archive.asOf },
      });
      return { identity, administratorId: input.administratorId };
    },
  });

  return {
    async review(db: PoolClient, archive: HistoricalArchive) {
      try {
        await workflow.review(db, archive);
      } catch (error) {
        if (isArchiveDataError(error)) throw policy.invalid('The archive contains records that cannot be restored under the current database schema.');
        throw error;
      }
    },
    restore(db: PoolClient, archive: HistoricalArchive, files: HistoricalFiles, input: RestoreInput) {
      if (!policy.canBind(archive, input.administratorId)) throw policy.invalid('Choose a recorded workspace administrator to bind.');
      return workflow.restore(db, archive, { files, input });
    },
  };
}
