import { releaseService, type ReleaseService } from './release-service.ts';
import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { documentVersions, type DocumentVersions } from '../../knowledge/src/documents.ts';
import type {} from '../../knowledge/src/document-versions.ts';
import type { ExportStorage } from '../../knowledge/src/export-storage.ts';
import type { PublishingBooks } from '../../knowledge/src/publishing-editions.ts';
import { knowledgeFileLimits, readKnowledgeFile, KnowledgeFileError } from '../../knowledge/src/xml/read.ts';
import { archiveRestore, isArchiveDataError } from '../../knowledge/src/xml/review.ts';
import { invalidTransfer, publishingXmlFormat, transferData, transferText, transferXml } from '../../knowledge/src/xml/transfer-format.ts';
import type { WorkingGroups } from '../../workspace/src/working-groups.ts';
import { definePlugin } from '../../sdk/src/sdk.ts';
import { commitIntent } from '../../runtime/src/idempotency.ts';
import { standaloneWorkspaceId } from '../../workspace/src/working-groups.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { PublishingError, recordId } from '../../runtime/src/record-input.ts';
import { editionRecords, importEditions, markdownImport, readEditionImport, type EditionImport, type ImportProvenance } from './edition-transfer.ts';
import { claimRestoredPublishing } from './publishing-archive-ownership.ts';
import { pinnedEvidenceRecords } from './publishing-evidence-archive.ts';
import { checkedMode, requireDestination, restoreDestination, type RestoreMode, type RestoreDestination } from './publishing-restore-contract.ts';
import { privateTestCopy } from '../../workspace/src/installation-test-copy.ts';
import { finishPublishingRestore, readPublishingArchive, restorePublishingArchive, validateArchivedReleases, type PublishingArchive } from './publishing-archive.ts';
import type {} from '../../knowledge/src/export-storage.ts';
import type {} from '../../runtime/src/database.ts';
import type {} from '../../knowledge/src/xml/historical-plugin.ts';
import { installationBackupJobs } from '../../knowledge/src/xml/workspace-backups.ts';

export type PublishingExport = { id: string; group_id: string | null; profile: 'current_edition' | 'historical_knowledge'; created_at: Date; sha256: string; bytes: string };
export type TransferPayload = ({ kind: 'import' } & EditionImport) | { kind: 'restore'; archive: PublishingArchive; source: string; snapshot: string; asOf: string; destination?: RestoreDestination };
type EditionReceipt = Omit<Awaited<ReturnType<typeof importEditions>>, 'editions'>;
export type TransferReceipt = ({ kind: 'import' } & EditionReceipt) | { kind: 'restore'; mode: RestoreMode; snapshot: string; destination?: RestoreDestination };
export type TransferReview = { id: string; group_id: string | null; sha256: string; expires_at: Date; payload: TransferPayload | null; receipt: TransferReceipt | null };

export function readTransferXml(stream: ReadableStream<Uint8Array>) {
  return readKnowledgeFile(stream, publishingXmlFormat, undefined, undefined, knowledgeFileLimits.archive);
}

export function requirePublishingAdministrator(actor: Actor) {
  if (!actor.administrator) throw new PublishingError(403, 'Only the installation administrator can back up or restore TreeSeed.');
}

export function publishingTransfers(pool: Pool, storage: ExportStorage, groups: WorkingGroups, books: PublishingBooks,
  backups: import('cordis').Context['historicalKnowledgeBackups'], versions: DocumentVersions = documentVersions, releases: ReleaseService = releaseService, evidence?: () => import('cordis').Context['publishingEvidence'] | undefined) {
  const artifacts = storage.xml;

  async function history(actor: Actor, group: string | null) {
    if (group) await groups.requireRole(pool, actor, group, 'reader');
    else requirePublishingAdministrator(actor);
    const { rows } = await pool.query<PublishingExport>(`SELECT * FROM tree_transfer_exports WHERE group_id IS NOT DISTINCT FROM $1::uuid
      ORDER BY created_at DESC, id LIMIT 100`, [group]);
    return rows;
  }

  async function download(actor: Actor, id: string) {
    const { rows: [entry] } = await pool.query<PublishingExport>('SELECT * FROM tree_transfer_exports WHERE id=$1', [recordId(id)]);
    if (!entry) throw new PublishingError(404, 'Export unavailable.');
    if (entry.group_id) await groups.requireRole(pool, actor, entry.group_id, 'reader');
    else requirePublishingAdministrator(actor);
    return { entry, ...await artifacts.download(id) };
  }

  async function saveExport(actor: { id: string }, group: string, id: string,
    make: (db: PoolClient, time: string) => Promise<{ bytes: number; sha256: string }>) {
    try {
      await inTransaction(pool, async db => {
        await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        const time = new Date().toISOString();
        const { bytes, sha256 } = await make(db, time);
        await db.query(`INSERT INTO tree_transfer_exports (id, group_id, profile, owner_id, created_at, sha256, bytes)
          VALUES ($1,$2,'current_edition',$3,$4,$5,$6)`, [id, group, actor.id, time, sha256, bytes]);
      });
    } catch (error) {
      await removeUnregistered(id);
      throw error;
    }
    return id;
  }

  async function preview(actor: Actor, id: string) {
    const { entry, stream } = await download(actor, id);
    const archive = await readTransferXml(stream);
    if (archive.sha256 !== entry.sha256) throw new PublishingError(409, 'The retained file no longer matches its saved checksum.');
    const counts = new Map<string, number>();
    for (const record of archive.records) {
      const type = record.props.kind!;
      const kind = type === 'pinned_evidence' ? 'pinned_' + transferText(transferData(record).kind) : type;
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
    return { entry, counts: [...counts].map(([kind, count]) => ({ kind, count })) };
  }

  async function removeUnregistered(id: string) {
    // A lost COMMIT response must not delete a file that the database registered.
    try {
      const { rowCount } = await pool.query('SELECT 1 FROM tree_transfer_exports WHERE id=$1', [id]);
      if (!rowCount) await artifacts.remove(id);
    } catch { /* Preserve bytes if registration could not be checked. */ }
  }

  async function exportEditions(actor: Actor, group: string, selected: string[]) {
    const id = randomUUID();
    return saveExport(actor, group, id, async (db, time) => {
      await groups.requireRole(db, actor, group, 'reader');
      if (!selected.length || new Set(selected).size !== selected.length) throw invalidTransfer('Select the exact editions to export.');
      const editions = await books.pinnedEditions(db, group, selected);
      if (editions.length !== selected.length) throw invalidTransfer('Choose editions in the selected working group.');
      const output = transferXml('current_edition', id, time, 'TreeSeed working group', [...editionRecords(editions), ...await pinnedEvidenceRecords(db, group, editions)], knowledgeFileLimits.archive);
      await artifacts.write(id, [output.xml]);
      return output;
    });
  }

  async function exportReleasedEditions(db: PoolClient, actor: Actor, source: { id: string; group_id: string; title: string; slug: string }, release: string, id: string) {
    requirePublishingAdministrator(actor);
    const found = await releases.findRelease<{ manifest: import('./collections.ts').Edition[] }>(db, standaloneWorkspaceId, recordId(release));
    if (found?.slug !== source.slug || found.withdrawn_at) throw new PublishingError(404, 'This release is unavailable.');
    const saved = await releases.openedRelease(found);
    const pins = saved.payload.manifest.map(edition => edition.id);
    const editions = await books.pinnedEditions(db, source.group_id, pins);
    if (editions.length !== pins.length) throw invalidTransfer('The release is missing an exact edition.');
    const at = new Date().toISOString();
    const records = [...editionRecords(editions, { id: source.id, title: source.title }), ...await pinnedEvidenceRecords(db, source.group_id, editions)];
    const output = transferXml('current_edition', id, at, 'TreeSeed working group', records, knowledgeFileLimits.archive);
    await artifacts.write(id, [output.xml]);
    await db.query(`INSERT INTO tree_transfer_exports (id,group_id,profile,owner_id,created_at,sha256,bytes)
      VALUES ($1,$2,'current_edition',$3,$4,$5,$6)`, [id, source.group_id, actor.id, at, output.sha256, output.bytes]);
  }

  async function backUp(actor: Actor, request: string = randomUUID()) {
    return (await backups.start(actor as never, request)).backupId;
  }

  async function backupJobs(actor: Actor) {
    requirePublishingAdministrator(actor);
    return installationBackupJobs(pool);
  }

  function restoreWorkflow(owner: string) {
    return archiveRestore({
      async write(db, archive: PublishingArchive) {
        await restorePublishingArchive(db, archive, owner);
        await validateArchivedReleases(db, archive, evidence?.());
      },
      async retain(db, archive, written: string[]) {
        for (const row of archive.rows.edition) await versions.retainArchivedEdition(db, transferText(row.id));
        for (const row of archive.rows.release) await releases.retainArchivedRelease(db, transferText(row.id));
        for (const artifact of archive.exports) {
          await artifacts.write(artifact.id, [Buffer.from(artifact.base64, 'base64')]);
          written.push(artifact.id);
        }
        await finishPublishingRestore(db);
      },
    });
  }

  async function review(actor: Actor, file: File, group: string | null, title: string, key?: string) {
    if (!file.size) throw invalidTransfer('Choose a file to review.');
    const markdown = !!group && /\.m(arkdown|d)$/i.test(file.name);
    if (file.size > (markdown ? knowledgeFileLimits.document : knowledgeFileLimits.archive)) throw new KnowledgeFileError(413, 'The file exceeds the import size limit.');
    if (group) await groups.requireRole(pool, actor, group, 'editor');
    else requirePublishingAdministrator(actor);
    const parsed = markdown ? undefined : await readTransferXml(file.stream());
    const id = randomUUID();
    let payload: TransferPayload;
    let sha256: string;
    if (parsed && !group) return withTransferDataErrors(() => inTransaction(pool, db => stageRestoreIn(db, actor, parsed, id)));
    else {
      if (parsed) {
        payload = { kind: 'import', ...readEditionImport(parsed) };
        sha256 = parsed.sha256;
      } else {
        const bytes = Buffer.from(await file.arrayBuffer());
        let text: string;
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
        catch { throw invalidTransfer('Choose a Markdown file encoded as UTF-8.'); }
        payload = { kind: 'import', editions: markdownImport(title, text), collections: [] };
        sha256 = createHash('sha256').update(bytes).digest('hex');
      }
    }
    const write = async (db: PoolClient) => {
      await db.query('DELETE FROM tree_transfer_reviews WHERE receipt IS NULL AND expires_at<=now()');
      await db.query(`INSERT INTO tree_transfer_reviews (id,owner_id,group_id,sha256,payload,expires_at)
        VALUES ($1,$2,$3,$4,$5,now()+interval '24 hours')`, [id, actor.id, group, sha256, JSON.stringify(payload)]);
      return id;
    };
    if (!key) return withTransferDataErrors(() => inTransaction(pool, write));
    return withTransferDataErrors(() => commitIntent(pool, {
      workspaceId: standaloneWorkspaceId, actorId: actor.id, targetId: group ?? standaloneWorkspaceId,
      operationId: 'stageKnowledgeXmlImport', idempotencyKey: key, normalizedInput: { group, sha256, title },
    }, {
      async authorize(db, replay) {
        if (group) await groups.requireRole(db, actor, group, 'editor');
        else requirePublishingAdministrator(actor);
        if (replay) await getReview(db, actor, replay);
      },
      execute: write,
    }, message => new PublishingError(409, message)));
  }

  async function stageRestoreIn(db: PoolClient, actor: Actor, parsed: Awaited<ReturnType<typeof readKnowledgeFile>>, id: string) {
    requirePublishingAdministrator(actor);
    const destination = await restoreDestination(db);
    requireDestination(destination, destination);
    const payload: TransferPayload = { kind: 'restore', archive: readPublishingArchive(parsed), snapshot: parsed.snapshotId,
      source: parsed.source, asOf: parsed.asOf, destination };
    await withTransferDataErrors(() => restoreWorkflow(actor.id).review(db, payload.archive));
    await db.query(`INSERT INTO tree_transfer_reviews(id,owner_id,group_id,sha256,payload,expires_at)
      VALUES ($1,$2,NULL,$3,$4,now()+interval '24 hours')`, [id,actor.id,parsed.sha256,JSON.stringify(payload)]);
    return id;
  }

  async function getReview(db: Pick<Pool, 'query'>, actor: Actor, id: string, lock = false) {
    const { rows: [entry] } = await db.query<TransferReview>(`SELECT * FROM tree_transfer_reviews WHERE id=$1 AND owner_id=$2${lock ? ' FOR UPDATE' : ''}`,
      [recordId(id), actor.id]);
    if (!entry) throw new PublishingError(404, 'Transfer review unavailable.');
    if (entry.group_id) await groups.requireRole(db, actor, entry.group_id, 'editor');
    else requirePublishingAdministrator(actor);
    if (!entry.receipt && entry.expires_at <= new Date()) throw new PublishingError(409, 'This review expired. Upload the file again.');
    return entry;
  }

  async function commitReview(actor: Actor, id: string, sha: string, mode: string,
    exchange?: { provenance: ImportProvenance; retain(db: PoolClient, receipt: Awaited<ReturnType<typeof importEditions>>): Promise<void> },
    authorize?: (db: PoolClient, entry: TransferReview) => Promise<void>) {
    const written: string[] = [];
    try {
      return await withTransferDataErrors(() => inTransaction(pool, async db => {
        const entry = await getReview(db, actor, id, true);
        if (entry.sha256 !== sha) throw new PublishingError(409, 'The file checksum differs from the reviewed upload.');
        await authorize?.(db, entry);
        if (entry.receipt) {
          if (entry.receipt.kind === 'restore' && entry.receipt.mode !== mode) {
            throw new PublishingError(409, 'The restore mode differs from the completed review.');
          }
          return entry.receipt;
        }
        const payload = entry.payload!;
        let receipt: TransferReceipt;
        if (payload.kind === 'import') {
          const result = await importEditions(db, actor, entry.group_id!, payload, versions, exchange?.provenance, evidence?.());
          await exchange?.retain(db, result);
          receipt = { kind: 'import', books: result.books, collections: result.collections };
        } else {
          if (exchange) throw invalidTransfer('Use a reviewed collection export for a marketplace import.');
          const selection = checkedMode(mode);
          const destination = await restoreDestination(db);
          requireDestination(destination, payload.destination ?? destination);
          await restoreWorkflow(actor.id).restore(db, payload.archive, written);
          await db.query('UPDATE installation_workspace SET test_copy=$1 WHERE singleton', [selection === 'test-copy']);
          receipt = { kind: 'restore', mode: selection, snapshot: payload.snapshot, destination };
        }
        await db.query('UPDATE tree_transfer_reviews SET receipt=$2, payload=NULL WHERE id=$1', [id, JSON.stringify(receipt)]);
        return receipt;
      }));
    } catch (error) {
      await Promise.all(written.map(removeUnregistered));
      throw error;
    }
  }

  const confirm = (actor: Actor, id: string, sha: string, mode: string) => commitReview(actor, id, sha, mode);
  const confirmExchangeImport = (actor: Actor, id: string, sha: string, provenance: ImportProvenance,
    retain: (db: PoolClient, receipt: Awaited<ReturnType<typeof importEditions>>) => Promise<void>) =>
    commitReview(actor, id, sha, '', { provenance, retain });

  async function claimGrants(actor: Actor) {
    if (!actor.administrator && await privateTestCopy(pool)) return;
    await inTransaction(pool, async db => {
      await db.query(`WITH grants AS (
      DELETE FROM tree_restored_group_grants WHERE email=lower($1)
        AND (SELECT count(*) FROM tree_users WHERE lower(email)=lower($1))=1 RETURNING group_id,role
    ) INSERT INTO tree_members (group_id,user_id,role) SELECT group_id,$2,role FROM grants
    ON CONFLICT (group_id,user_id) DO NOTHING`, [actor.email, actor.id]);
      await claimRestoredPublishing(db);
    });
  }

  async function collectionOrder(actor: Actor, group: string, collection: string) {
    await groups.requireRole(pool, actor, group, 'reader');
    const { rows: [row] } = await pool.query<{ editions: string[] }>(
      'SELECT p.editions FROM tree_imported_collection_pins p JOIN tree_collections c ON c.id=p.collection_id WHERE c.id=$1 AND c.group_id=$2',
      [collection, group]);
    return row?.editions ?? [];
  }

  const confirmApproved = (actor: Actor, id: string, sha: string, mode: string, authorize: NonNullable<Parameters<typeof commitReview>[5]>) =>
    commitReview(actor, id, sha, mode, undefined, authorize);

  return { collectionOrder, history, download, preview, exportEditions, exportReleasedEditions, removeUnregistered,
    backUp, backupJobs, backupStatus: (actor: Actor, id: string) => backups.status(actor as never, id), review,
    getReview: getReview.bind(null, pool), stageRestoreIn, confirm, confirmApproved, confirmExchangeImport, claimGrants };
}

async function withTransferDataErrors<Result>(work: () => Promise<Result>) {
  try { return await work(); }
  catch (error) {
    if (isArchiveDataError(error)) throw invalidTransfer('The archive cannot be restored under the current publishing schema.');
    throw error;
  }
}

export type PublishingTransfers = ReturnType<typeof publishingTransfers>;
declare module 'cordis' { interface Context { publishingTransfers: PublishingTransfers; } }

export default definePlugin({
  catalogScoped: true,
  provides: ['publishingTransfers'],
  inject: ['publishingDatabase','publishingExportStorage','publishingWorkingGroups','publishingBooks','historicalKnowledgeBackups','publishingDocumentVersions','publishingReleaseService'],
  migrations: ['./../../../config/postgres/migrations/002_publishing_transfers.sql'],
  appendedMigrations: ['./../../../config/postgres/migrations/029_publishing_preservation.sql'],
  apply(ctx) {
    const transfers = publishingTransfers(ctx.publishingDatabase, ctx.publishingExportStorage, ctx.publishingWorkingGroups, ctx.publishingBooks, ctx.historicalKnowledgeBackups, ctx.publishingDocumentVersions, ctx.publishingReleaseService, () => ctx.get('publishingEvidence'));
    ctx.provide('publishingTransfers', transfers);
  },
});
