import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Actor } from '../../access/src/publishing-identity.ts';
import type { ExportStorage } from '../../knowledge/src/export-storage.ts';
import { storeArchiveBackup } from '../../knowledge/src/xml/archive-files.ts';
import { xmlHeader, xmlRecords } from '../../knowledge/src/xml/format.ts';
import { runBackupJob } from '../../knowledge/src/xml/backup-worker.ts';
import type { PublishingBooks } from '../../knowledge/src/publishing-editions.ts';
import { knowledgeFileLimits, readKnowledgeFile, KnowledgeFileError } from '../../knowledge/src/xml/read.ts';
import { reviewArchiveWrites, isArchiveDataError } from '../../knowledge/src/xml/review.ts';
import { invalidTransfer, publishingXmlFormat, transferXml } from '../../knowledge/src/xml/transfer-format.ts';
import type { WorkingGroups } from '../../workspace/src/working-groups.ts';
import { definePlugin } from '../../sdk/src/sdk.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { PublishingError, recordId } from '../../runtime/src/record-input.ts';
import { editionRecords, importEditions, markdownImport, readEditionImport, type EditionImport } from './edition-transfer.ts';
import { capturePublishingArchive, finishPublishingRestore, readPublishingArchive, restorePublishingArchive, type PublishingArchive } from './publishing-archive.ts';
import type {} from '../../knowledge/src/export-storage.ts';
import type {} from '../../runtime/src/database.ts';

type Job = { id: string; owner_id: string; state: 'queued' | 'creating' | 'ready' | 'failed'; requested_at: Date; export_id: string | null };
type Export = { id: string; group_id: string | null; profile: 'current_edition' | 'historical_knowledge'; created_at: Date; sha256: string; bytes: string };
type Payload = ({ kind: 'import' } & EditionImport) | { kind: 'restore'; archive: PublishingArchive; source: string; snapshot: string; asOf: string };
type Receipt = ({ kind: 'import' } & Awaited<ReturnType<typeof importEditions>>) | { kind: 'restore'; mode: 'recovery' | 'test-copy'; snapshot: string };
type Review = { id: string; group_id: string | null; sha256: string; expires_at: Date; payload: Payload | null; receipt: Receipt | null };

export function requirePublishingAdministrator(actor: Actor) {
  if (!actor.administrator) throw new PublishingError(403, 'Only the installation administrator can back up or restore TreeSeed.');
}

export function publishingTransfers(pool: Pool, storage: ExportStorage, groups: WorkingGroups, books: PublishingBooks) {
  const artifacts = storage.xml;

  async function history(actor: Actor, group: string | null) {
    if (group) await groups.requireRole(pool, actor, group, 'reader');
    else requirePublishingAdministrator(actor);
    const { rows } = await pool.query<Export>(`SELECT * FROM tree_transfer_exports WHERE group_id IS NOT DISTINCT FROM $1::uuid
      ORDER BY created_at DESC, id LIMIT 100`, [group]);
    return rows;
  }

  async function download(actor: Actor, id: string) {
    const { rows: [entry] } = await pool.query<Export>('SELECT * FROM tree_transfer_exports WHERE id=$1', [recordId(id)]);
    if (!entry) throw new PublishingError(404, 'Export unavailable.');
    if (entry.group_id) await groups.requireRole(pool, actor, entry.group_id, 'reader');
    else requirePublishingAdministrator(actor);
    return { entry, ...await artifacts.download(id) };
  }

  async function saveExport(actor: { id: string }, group: string | null, id: string,
    make: (db: PoolClient, time: string) => Promise<{ bytes: number; sha256: string }>) {
    try {
      await inTransaction(pool, async db => {
        await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        const profile = group ? 'current_edition' : 'historical_knowledge';
        const time = new Date().toISOString();
        const { bytes, sha256 } = await make(db, time);
        await db.query(`INSERT INTO tree_transfer_exports (id, group_id, profile, owner_id, created_at, sha256, bytes)
          VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id, group, profile, actor.id, time, sha256, bytes]);
        if (!group) await db.query("UPDATE tree_transfer_backups SET state='ready',export_id=$1 WHERE id=$1", [id]);
      });
    } catch (error) {
      await removeUnregistered(id);
      throw error;
    }
    return id;
  }

  async function preview(actor: Actor, id: string) {
    const { entry, stream } = await download(actor, id);
    const archive = await readKnowledgeFile(stream, publishingXmlFormat);
    const counts = new Map<string, number>();
    for (const record of archive.records) {
      const kind = record.props.kind!;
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
      const output = transferXml('current_edition', id, time, 'TreeSeed working group', editionRecords(editions));
      await artifacts.write(id, [output.xml]);
      return output;
    });
  }

  async function backUp(actor: Actor) {
    requirePublishingAdministrator(actor);
    const id = randomUUID();
    await pool.query("INSERT INTO tree_transfer_backups (id,owner_id,state) VALUES ($1,$2,'queued')", [id, actor.id]);
    return id;
  }

  async function backupJobs(actor: Actor) {
    requirePublishingAdministrator(actor);
    const { rows } = await pool.query<Job>('SELECT * FROM tree_transfer_backups ORDER BY requested_at DESC,id LIMIT 10');
    return rows;
  }

  function tick() {
    return runBackupJob(pool, 'treeseed-publishing-backup', {
      async claim(worker) {
        const { rows: [job] } = await worker.query<Job>(`UPDATE tree_transfer_backups SET state='creating' WHERE id=(
          SELECT id FROM tree_transfer_backups WHERE state IN ('creating','queued') ORDER BY (state='creating') DESC,requested_at,id LIMIT 1
        ) RETURNING *`);
        return job;
      },
      async execute(job) {
        await removeUnregistered(job.id);
        await saveExport({ id: job.owner_id }, null, job.id, async (db, time) => {
          const { archive, blobs } = await capturePublishingArchive(db, storage.archive);
          function* prefix() {
            yield* xmlHeader(publishingXmlFormat, { id: job.id, profile: 'historical_knowledge', asOf: time }, 'TreeSeed installation');
            yield* xmlRecords(archive);
          }
          const output = await storeArchiveBackup(storage.archive, job.id, prefix(), async () => blobs);
          if (output.bytes > knowledgeFileLimits.archive) throw new KnowledgeFileError(413, 'The archive exceeds the restore size limit.');
          return output;
        });
      },
      async fail(worker, job, error) {
        console.error('Publishing backup failed', error instanceof Error ? error.message : 'Unknown error');
        await worker.query("UPDATE tree_transfer_backups SET state='failed' WHERE id=$1 AND state<>'ready'", [job.id]);
      },
    });
  }

  async function review(actor: Actor, file: File, group: string | null, title: string) {
    if (!file.size) throw invalidTransfer('Choose a file to review.');
    if (file.size > (group ? knowledgeFileLimits.document : knowledgeFileLimits.archive)) throw new KnowledgeFileError(413, 'The file exceeds the import size limit.');
    if (group) await groups.requireRole(pool, actor, group, 'editor');
    else requirePublishingAdministrator(actor);
    const markdown = !!group && /\.m(arkdown|d)$/i.test(file.name);
    const parsed = markdown ? undefined : await readKnowledgeFile(file.stream(), publishingXmlFormat);
    const id = randomUUID();
    let payload: Payload;
    let sha256: string;
    if (parsed && !group) {
      payload = { kind: 'restore', archive: readPublishingArchive(parsed), snapshot: parsed.snapshotId, source: parsed.source, asOf: parsed.asOf };
      sha256 = parsed.sha256;
    } else {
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
    await withTransferDataErrors(() => inTransaction(pool, async db => {
      if (payload.kind === 'restore') await reviewArchiveWrites(db, () => restorePublishingArchive(db, payload.archive, actor.id));
      await db.query('DELETE FROM tree_transfer_reviews WHERE receipt IS NULL AND expires_at<=now()');
      await db.query(`INSERT INTO tree_transfer_reviews (id,owner_id,group_id,sha256,payload,expires_at)
        VALUES ($1,$2,$3,$4,$5,now()+interval '24 hours')`, [id, actor.id, group, sha256, JSON.stringify(payload)]);
    }));
    return id;
  }

  async function getReview(db: Pick<Pool, 'query'>, actor: Actor, id: string, lock = false) {
    const { rows: [entry] } = await db.query<Review>(`SELECT * FROM tree_transfer_reviews WHERE id=$1 AND owner_id=$2${lock ? ' FOR UPDATE' : ''}`,
      [recordId(id), actor.id]);
    if (!entry) throw new PublishingError(404, 'Transfer review unavailable.');
    if (entry.group_id) await groups.requireRole(db, actor, entry.group_id, 'editor');
    else requirePublishingAdministrator(actor);
    if (!entry.receipt && entry.expires_at <= new Date()) throw new PublishingError(409, 'This review expired. Upload the file again.');
    return entry;
  }

  async function confirm(actor: Actor, id: string, sha: string, mode: string) {
    const written: string[] = [];
    try {
      return await withTransferDataErrors(() => inTransaction(pool, async db => {
        const entry = await getReview(db, actor, id, true);
        if (entry.sha256 !== sha) throw new PublishingError(409, 'The file checksum differs from the reviewed upload.');
        if (entry.receipt) return entry.receipt;
        const payload = entry.payload!;
        let receipt: Receipt;
        if (payload.kind === 'import') receipt = { kind: 'import', ...await importEditions(db, actor, entry.group_id!, payload) };
        else {
          if (mode !== 'recovery' && mode !== 'test-copy') throw invalidTransfer('Choose Recovery or Test copy.');
          await restorePublishingArchive(db, payload.archive, actor.id);
          for (const artifact of payload.archive.exports) {
            await artifacts.write(artifact.id, [Buffer.from(artifact.base64, 'base64')]);
            written.push(artifact.id);
          }
          await finishPublishingRestore(db);
          receipt = { kind: 'restore', mode, snapshot: payload.snapshot };
        }
        await db.query('UPDATE tree_transfer_reviews SET receipt=$2, payload=NULL WHERE id=$1', [id, JSON.stringify(receipt)]);
        return receipt;
      }));
    } catch (error) {
      await Promise.all(written.map(removeUnregistered));
      throw error;
    }
  }

  async function claimGrants(actor: Actor) {
    await pool.query(`WITH grants AS (
      DELETE FROM tree_restored_group_grants WHERE email=lower($1)
        AND (SELECT count(*) FROM tree_users WHERE lower(email)=lower($1))=1 RETURNING group_id,role
    ) INSERT INTO tree_members (group_id,user_id,role) SELECT group_id,$2,role FROM grants
    ON CONFLICT (group_id,user_id) DO NOTHING`, [actor.email, actor.id]);
  }

  async function collectionOrder(actor: Actor, group: string, collection: string) {
    await groups.requireRole(pool, actor, group, 'reader');
    const { rows: [row] } = await pool.query<{ editions: string[] }>(
      'SELECT p.editions FROM tree_imported_collection_pins p JOIN tree_collections c ON c.id=p.collection_id WHERE c.id=$1 AND c.group_id=$2',
      [collection, group]);
    return row?.editions ?? [];
  }

  return { collectionOrder, history, download, preview, exportEditions, backUp, backupJobs, tick, review, getReview: getReview.bind(null, pool), confirm, claimGrants };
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
  provides: ['publishingTransfers'],
  inject: ['publishingDatabase','publishingExportStorage','publishingWorkingGroups','publishingBooks'],
  migrations: ['./../../../config/postgres/migrations/002_publishing_transfers.sql'],
  apply(ctx) {
    const transfers = publishingTransfers(ctx.publishingDatabase, ctx.publishingExportStorage, ctx.publishingWorkingGroups, ctx.publishingBooks);
    ctx.provide('publishingTransfers', transfers);
    ctx.effect(() => {
      let current: Promise<unknown> | undefined;
      const timer = setInterval(() => {
        if (current) return;
        current = transfers.tick().catch(error => console.error('Publishing backup runner failed', error)).finally(() => { current = undefined; });
      }, 1_000);
      return async () => { clearInterval(timer); await current; };
    });
  },
});
