import { randomUUID } from 'node:crypto';
import type { Context } from 'cordis';
import type { PoolClient } from 'pg';
import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { PublishingAgentProblem, type PublishingAgent } from '../../access/src/publishing-agent-access.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { commitIntent } from '../../runtime/src/idempotency.ts';
import { digestJson } from '../../runtime/src/digest.ts';
import { PublishingError, recordId } from '../../runtime/src/record-input.ts';
import { standaloneWorkspaceId as workspace } from '../../workspace/src/working-groups.ts';
import { knowledgeFileLimits, readKnowledgeFile } from '../../knowledge/src/xml/read.ts';
import { decodeArchiveBlob } from '../../knowledge/src/xml/archive-files.ts';
import { invalidTransfer, publishingXmlFormat } from '../../knowledge/src/xml/transfer-format.ts';
import { ReleaseApprovalProblem } from './collection-approvals.ts';
import { validateArchiveRelations, type PublishingArchive } from './publishing-archive.ts';
import { hashBytes } from './publishing-evidence-archive.ts';
import { readTransferXml, requirePublishingAdministrator, type PublishingExport, type TransferPayload } from './publishing-transfers.ts';
import { byteChunk, checkedMode, requireDestination, restoreApprovalPath, restoreDestination,
  type ArchiveFile, type RestoreDestination, type RestoreMode, type RestoreResult } from './publishing-restore-contract.ts';

type Query = Pick<PoolClient,'query'>;
type AgentGrant = Pick<PublishingAgent,'subject'|'client'|'sponsor'|'name'> & { binding: string };
type Proof = { files: { id: string; sha256: string }[]; editions: string[]; releases: string[];
  access: PublishingArchive['grants'] };
type Approval = { id: string; agent: AgentGrant; archive: ArchiveFile; destination: RestoreDestination; mode: RestoreMode;
  digest: string; source: string; cutoff: Date; counts: Record<string,number>; proof: Proof; expires_at: Date;
  decision: 'approved'|'declined'|null; decided_by: string|null };

const key = (agent: Pick<AgentGrant,'subject'|'client'|'sponsor'>) => JSON.stringify([agent.subject,agent.client,agent.sponsor]);
const who = (agent: AgentGrant) => 'preservation:' + key(agent);
const unavailable = () => new PublishingError(404, 'Preservation record unavailable.');
const conflict = (message: string) => new PublishingError(409, message);
const changed = (message = 'The archive, mode, destination, or approval changed. Stage a fresh restore.') =>
  new ReleaseApprovalProblem('approval_binding_mismatch', message);
const approvalRequired = () => new ReleaseApprovalProblem('approval_required', 'A human administrator must approve this exact restore.');
const scopeRequired = () => new PublishingAgentProblem('scope_required', 'This agent needs an installation backup and restore grant.');

function fileInfo(entry: PublishingExport): ArchiveFile {
  return { archive: entry.id, sha256: entry.sha256, cutoff: entry.created_at.toISOString(), bytes: Number(entry.bytes), profile: entry.profile };
}

export function archiveCounts(archive: PublishingArchive) {
  return {
    workingGroups: archive.rows.group.length, books: archive.rows.document.length, editions: archive.rows.edition.length,
    releases: archive.rows.release.length, sources: (archive.rows.evidence_record ?? []).filter(row => row.kind === 'source').length,
    files: (archive.files ?? []).length, drafts: (archive.owned ?? []).filter(row => row.kind === 'draft').length,
    references: (archive.owned ?? []).filter(row => row.kind === 'reference').length,
  };
}

function restoreProof(archive: PublishingArchive): Proof {
  return {
    files: (archive.files ?? []).map(file => ({ id: file.revision, sha256: file.sha256 })),
    editions: archive.rows.edition.map(row => recordId(row.id)), releases: archive.rows.release.map(row => recordId(row.id)),
    access: archive.grants,
  };
}

function agentActor(agent: AgentGrant, actor: Actor): Actor {
  return { ...actor, id: who(agent) };
}

async function assertRestored(db: Query, proof: Proof, mode: RestoreMode) {
  await validateArchiveRelations(db);
  const { rows: [state] } = await db.query<{ editions: number; releases: number; test_copy: boolean; unbound: number }>(`
    SELECT (SELECT count(*)::int FROM document_editions WHERE id=ANY($1::text[])) AS editions,
       (SELECT count(*)::int FROM publications WHERE id=ANY($2::text[])) AS releases,
       test_copy,
       (SELECT count(*)::int FROM jsonb_to_recordset($3) AS entry(group_id uuid,email text,role text)
         WHERE NOT EXISTS (SELECT 1 FROM tree_restored_group_grants g WHERE g.group_id=entry.group_id AND g.email=entry.email AND g.role=entry.role)
           AND NOT EXISTS (SELECT 1 FROM tree_members m JOIN tree_users u ON u.id=m.user_id
             WHERE m.group_id=entry.group_id AND lower(u.email)=entry.email AND m.role=entry.role)) AS unbound
    FROM installation_workspace WHERE singleton`, [proof.editions, proof.releases, JSON.stringify(proof.access)]);
  if (!state || state.editions !== proof.editions.length || state.releases !== proof.releases.length || state.unbound ||
      state.test_copy !== (mode === 'test-copy')) throw conflict('Restored addresses or access no longer match the archive.');
  const fileIds = proof.files.map(file => file.id);
  const { rows } = await db.query<{ id: string; bytes: Buffer | null }>(
    'SELECT id,bytes FROM publishing_evidence_revisions WHERE id=ANY($1::uuid[])', [fileIds]);
  const expected = new Map(proof.files.map(file => [file.id,file.sha256]));
  if (rows.length !== expected.size || rows.some(row => !row.bytes || hashBytes(row.bytes) !== expected.get(row.id))) {
    throw conflict('Restored file bytes no longer match the archive.');
  }
}

function preservation(ctx: Context) {
  const { publishingDatabase: pool, publishingAgentAccess: access, publishingTransfers: transfers, publishingCollections: collections } = ctx;

  async function currentAdministrator(db: Query, id: string) {
    const { rows: [actor] } = await db.query<Actor>('SELECT id,email,administrator FROM tree_users WHERE id=$1', [id]);
    if (!actor?.administrator) throw scopeRequired();
    return actor;
  }

  async function authorise(db: Query, identity: Pick<AgentGrant,'subject'|'client'|'sponsor'>) {
    const agent = access.sponsoredAgents(identity.sponsor).find(item => item.subject === identity.subject && item.client === identity.client);
    if (!agent) throw scopeRequired();
    const actor = await currentAdministrator(db, agent.sponsor);
    const { rows: [grant] } = await db.query<{ binding: string }>(`SELECT binding FROM publishing_archive_grants
      WHERE sponsor_id=$1 AND agent_subject=$2 AND agent_client=$3`, [agent.sponsor,agent.subject,agent.client]);
    if (!grant) throw scopeRequired();
    return { actor, agent: { ...agent, binding: grant.binding } };
  }

  async function currentApproval(db: Query, id: string) {
    const { rows: [review] } = await db.query<Approval>('SELECT * FROM publishing_restore_approvals WHERE id=$1', [recordId(id)]);
    if (!review) throw unavailable();
    return review;
  }

  async function agentReview(db: Query, agent: PublishingAgent, id: string) {
    const grant = await authorise(db, agent);
    const review = await currentApproval(db, id);
    if (key(grant.agent) !== key(review.agent)) throw unavailable();
    if (grant.agent.binding !== review.agent.binding) throw changed();
    return { review, actor: agentActor(grant.agent, grant.actor) };
  }

  async function valid(db: Query, review: Approval) {
    if (review.expires_at.getTime() <= Date.now()) throw changed('This restore approval expired. Stage a fresh review.');
    const current = await restoreDestination(db);
    requireDestination(current, review.destination);
    const grant = await authorise(db, review.agent);
    if (grant.agent.binding !== review.agent.binding) throw changed();
    if (review.decision === 'approved') {
      try { await currentAdministrator(db, review.decided_by!); }
      catch (error) { if (error instanceof PublishingError) throw changed(); throw error; }
    }
  }

  async function describes(db: Query, review: Approval) {
    const { rows: [item] } = await db.query<{ receipt: { snapshot: string } | null }>('SELECT receipt FROM tree_transfer_reviews WHERE id=$1', [review.id]);
    let status = 'pending';
    if (item?.receipt) status = 'restored';
    else if (review.decision === 'declined') status = 'declined';
    else if (review.expires_at.getTime() <= Date.now()) status = 'expired';
    else {
      try { await valid(db, review); status = review.decision ?? 'pending'; }
      catch (error) { if (!(error instanceof PublishingError)) throw error; status = 'stale'; }
    }
    const receipt = item?.receipt && result(review,item.receipt.snapshot);
    return { review: review.id, path: restoreApprovalPath(review.id), digest: review.digest, archive: review.archive, mode: review.mode,
      destination: review.destination, expiresAt: review.expires_at.toISOString(), source: review.source,
      cutoff: review.cutoff.toISOString(), counts: review.counts, status, ...(receipt && { receipt }) };
  }

  function result(review: Approval, snapshot: string): RestoreResult {
    return { snapshot, archive: review.archive, mode: review.mode, destination: review.destination, counts: review.counts };
  }

  async function archiveInfo(actor: Actor, id: string) {
    const { entry, stream } = await transfers.download(actor, id);
    const parsed = await readTransferXml(stream);
    if (parsed.sha256 !== entry.sha256) throw conflict('The retained archive no longer matches its saved checksum.');
    return fileInfo(entry);
  }

  return {
    async agents(actor: Actor) {
      requirePublishingAdministrator(actor);
      const { rows } = await pool.query<{ agent_subject: string; agent_client: string }>(
        'SELECT agent_subject,agent_client FROM publishing_archive_grants WHERE sponsor_id=$1', [actor.id]);
      return access.sponsoredAgents(actor.id).map(agent => ({ name: agent.name, subject: agent.subject,
        granted: rows.some(row => row.agent_subject === agent.subject && row.agent_client === agent.client) }));
    },
    async grant(actor: Actor, subject: string, enabled: boolean) {
      requirePublishingAdministrator(actor);
      const agent = access.sponsoredAgents(actor.id).find(item => item.subject === subject);
      if (!agent) throw unavailable();
      if (enabled) await pool.query(`INSERT INTO publishing_archive_grants (sponsor_id,agent_subject,agent_client,binding)
          VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [actor.id,agent.subject,agent.client,randomUUID()]);
      else await pool.query('DELETE FROM publishing_archive_grants WHERE sponsor_id=$1 AND agent_subject=$2 AND agent_client=$3',
        [actor.id,agent.subject,agent.client]);
    },
    async pending(actor: Actor) {
      requirePublishingAdministrator(actor);
      const { rows } = await pool.query<{ id: string; name: string; mode: RestoreMode }>(`
        SELECT id,agent->>'name' AS name,mode FROM publishing_restore_approvals
        WHERE decision IS NULL AND expires_at>clock_timestamp() ORDER BY expires_at DESC LIMIT 25`);
      return rows.map(row => ({ ...row, path: restoreApprovalPath(row.id) }));
    },
    async browserReview(actor: Actor, review: string) {
      requirePublishingAdministrator(actor);
      const row = await currentApproval(pool, review);
      return { ...await describes(pool, row), requester: row.agent.name };
    },
    async decide(actor: Actor, id: string, digest: string, choice: string) {
      requirePublishingAdministrator(actor);
      await inTransaction(pool, async db => {
        await currentAdministrator(db, actor.id);
        await db.query('SELECT id FROM tree_transfer_reviews WHERE id=$1 FOR UPDATE', [recordId(id)]);
        const review = await currentApproval(db, id);
        if (review.digest !== digest) throw changed();
        if (choice !== 'approve' && choice !== 'decline') throw new PublishingError(422, 'Choose Approve or Decline.');
        const decision = choice === 'approve' ? 'approved' : 'declined';
        if (review.decision === decision && actor.id === review.decided_by) return;
        if (review.decision) throw conflict('An administrator has already decided this request.');
        if (decision === 'approved') await valid(db, review);
        await db.query('UPDATE publishing_restore_approvals SET decision=$2,decided_by=$3 WHERE id=$1', [id,decision,actor.id]);
      });
    },
    async export(agent: PublishingAgent, collection: string, release: string, request: string) {
      const id = randomUUID();
      try {
        const saved = await commitIntent(pool, { workspaceId: workspace, actorId: 'archive-export:' + key(agent),
          operationId: 'exportExactRelease', targetId: recordId(collection), idempotencyKey: recordId(request), normalizedInput: { release: recordId(release) } }, {
          authorize: async db => { await authorise(db, agent); },
          async execute(db) {
            const { actor } = await authorise(db, agent);
            const entry = await collections.collection(actor, collection, 'reader', db);
            await transfers.exportReleasedEditions(db, actor, entry, release, id);
            return id;
          },
        }, conflict);
        return archiveInfo((await authorise(pool, agent)).actor,saved);
      } catch (error) {
        await transfers.removeUnregistered(id);
        throw error;
      }
    },
    async backup(agent: PublishingAgent, request: string) {
      const grant = await authorise(pool, agent);
      const job = await transfers.backUp(grant.actor, digestJson([who(grant.agent),recordId(request)]));
      return this.backupStatus(agent, job);
    },
    async backupStatus(agent: PublishingAgent, job: string) {
      const { actor } = await authorise(pool, agent);
      const state = await transfers.backupStatus(actor, job);
      const file = state.state === 'ready' && (await transfers.backupJobs(actor)).find(item => item.id === job)?.export_id;
      const exact = state.snapshot?.snapshotId ?? file;
      const saved = exact ? await transfers.download(actor, exact) : undefined;
      if (saved) await saved.stream.cancel();
      return { job, requestedAt: state.requestedAt, state: state.state, ...(saved && { file: fileInfo(saved.entry) }),
        ...(state.problem && { problem: state.problem.message }) };
    },
    async verifyArchive(agent: PublishingAgent, id: string) {
      return archiveInfo((await authorise(pool, agent)).actor, id);
    },
    async read(agent: PublishingAgent, id: string, offset: number) {
      const { actor } = await authorise(pool, agent);
      const { stream, entry } = await transfers.download(actor, id);
      const file = fileInfo(entry);
      const reader = stream.getReader();
      const segments: Buffer[] = [];
      let total = 0;
      const end = Math.min(offset + byteChunk, file.bytes);
      try {
        if (offset >= file.bytes) throw invalidTransfer('Choose an offset inside the retained archive.');
        while (total < end) {
          const chunk = await reader.read();
          if (chunk.done) throw conflict('The retained archive ended before the requested offset.');
          const bytes = Buffer.from(chunk.value);
          if (total + bytes.length > offset) segments.push(bytes.subarray(Math.max(0,offset-total),end-total));
          total += bytes.length;
        }
      } finally { await reader.cancel(); reader.releaseLock(); }
      return { offset, data: Buffer.concat(segments).toString('base64'), nextOffset: end < file.bytes ? end : null, file };
    },
    async upload(agent: PublishingAgent, id: string, offset: number, total: number, encoded: string) {
      const bytes = decodeArchiveBlob(encoded, invalidTransfer);
      if (!bytes.length || bytes.length > byteChunk || total > knowledgeFileLimits.archive || offset + bytes.length > total) throw invalidTransfer();
      return inTransaction(pool, async db => {
        const grant = await authorise(db, agent);
        await db.query('DELETE FROM publishing_archive_uploads WHERE expires_at<=now()');
        if (!offset) await db.query(`INSERT INTO publishing_archive_uploads (id,agent,total_bytes,expires_at)
          VALUES ($1,$2,$3,now()+interval '1 hour') ON CONFLICT DO NOTHING`, [recordId(id),grant.agent,total]);
        const { rows: [file] } = await db.query<{ agent: AgentGrant; total_bytes: number; received_bytes: number }>(
          'SELECT * FROM publishing_archive_uploads WHERE id=$1 FOR UPDATE', [recordId(id)]);
        if (!file || key(file.agent) !== key(grant.agent)) throw unavailable();
        if (file.total_bytes !== total || file.agent.binding !== grant.agent.binding || offset > file.received_bytes) throw changed('Archive upload length, offset, or authorization changed.');
        if (offset < file.received_bytes) {
          const { rows: [old] } = await db.query<{ bytes: Buffer }>(
            'SELECT bytes FROM publishing_archive_parts WHERE upload_id=$1 AND byte_offset=$2', [id,offset]);
          if (!old?.bytes.equals(bytes)) throw conflict('This archive offset already contains different bytes.');
          return { archive: id, receivedBytes: file.received_bytes, totalBytes: total };
        }
        await db.query('INSERT INTO publishing_archive_parts (upload_id,byte_offset,bytes) VALUES ($1,$2,$3)', [id,offset,bytes]);
        await db.query('UPDATE publishing_archive_uploads SET received_bytes=$2 WHERE id=$1', [id,offset + bytes.length]);
        return { archive: id, receivedBytes: offset + bytes.length, totalBytes: total };
      });
    },
    async destination(agent: PublishingAgent) {
      await authorise(pool, agent);
      return restoreDestination(pool);
    },
    async stage(agent: PublishingAgent, input: { archive: string; sha256: string; mode: string; destination: string; request: string }) {
      const mode = checkedMode(input.mode);
      const reviewId = await commitIntent(pool, { workspaceId: workspace, actorId: 'archive-restore:' + key(agent),
        operationId: 'stageKnowledgeRestore', targetId: recordId(input.destination), idempotencyKey: recordId(input.request),
        normalizedInput: { archive: recordId(input.archive), sha256: input.sha256, mode } }, {
        authorize: async db => { await authorise(db, agent); },
        async execute(db) {
          const grant = await authorise(db, agent);
          const target = await restoreDestination(db);
          requireDestination(target, { id: input.destination, origin: target.origin });
          const { rows: [upload] } = await db.query<{ agent: AgentGrant; total_bytes: number; received_bytes: number }>(
            'SELECT * FROM publishing_archive_uploads WHERE id=$1 AND expires_at>now() FOR SHARE', [input.archive]);
          if (!upload || key(upload.agent) !== key(grant.agent) || upload.agent.binding !== grant.agent.binding) throw unavailable();
          if (upload.received_bytes !== upload.total_bytes) throw conflict('Finish uploading the exact archive first.');
          const { rows } = await db.query<{ bytes: Buffer }>('SELECT bytes FROM publishing_archive_parts WHERE upload_id=$1 ORDER BY byte_offset', [input.archive]);
          const bytes = Buffer.concat(rows.map(row => row.bytes));
          if (bytes.length !== upload.total_bytes || hashBytes(bytes) !== input.sha256) throw changed('The uploaded archive does not match the supplied checksum.');
          const parsed = await readKnowledgeFile(new Blob([new Uint8Array(bytes)]).stream(), publishingXmlFormat, ['historical_knowledge']);
          const id = randomUUID();
          await transfers.stageRestoreIn(db, agentActor(grant.agent,grant.actor), parsed, id);
          const { rows: [staged] } = await db.query<{ payload: Extract<TransferPayload,{ kind: 'restore' }> }>(
            'SELECT payload FROM tree_transfer_reviews WHERE id=$1', [id]);
          const proof = restoreProof(staged!.payload.archive);
          const counts = archiveCounts(staged!.payload.archive);
          const file: ArchiveFile = { archive: input.archive, sha256: input.sha256, bytes: bytes.length, cutoff: parsed.asOf, profile: 'historical_knowledge' };
          const expiry = new Date(Date.now() + 30 * 60 * 1000);
          const exact = digestJson({ id, file, mode, target, agent: grant.agent, expires: expiry.toISOString() });
          await db.query(`INSERT INTO publishing_restore_approvals (id,agent,archive,destination,mode,digest,source,cutoff,counts,proof,expires_at)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [id,grant.agent,file,target,mode,exact,parsed.source,parsed.asOf,counts,proof,expiry]);
          return id;
        },
      }, conflict);
      const { review } = await agentReview(pool, agent, reviewId);
      return describes(pool, review);
    },
    async status(agent: PublishingAgent, id: string) {
      return describes(pool, (await agentReview(pool, agent, id)).review);
    },
    async commit(agent: PublishingAgent, id: string, digest: string) {
      const { review, actor } = await agentReview(pool, agent, id);
      const receipt = await transfers.confirmApproved(actor, id, review.archive.sha256, review.mode, async (db, item) => {
        const current = (await agentReview(db, agent, id)).review;
        if (current.digest !== digest) throw changed();
        if (current.decision !== 'approved') throw approvalRequired();
        if (!item.receipt) {
          try { await valid(db, current); }
          catch (error) { if (error instanceof PublishingError && error.status === 409) throw changed(error.message); throw error; }
        }
      });
      if (receipt.kind !== 'restore') throw unavailable();
      return result(review, receipt.snapshot);
    },
    async verifyRestore(agent: PublishingAgent, id: string) {
      const { review, actor } = await agentReview(pool, agent, id);
      const { receipt } = await transfers.getReview(actor, id);
      if (receipt?.kind !== 'restore') throw unavailable();
      await inTransaction(pool, db => assertRestored(db, review.proof, review.mode));
      return result(review, receipt.snapshot);
    },
  };
}

declare module 'cordis' {
  interface Context { publishingPreservation: ReturnType<typeof preservation>; }
}

function enrolled(actor: PublishingAgent | null, channel: 'api'|'mcp') {
  if (channel !== 'mcp' || actor?.kind !== 'agent') throw scopeRequired();
  return actor;
}

export default definePlugin({
  catalogScoped: true,
  provides: ['publishingPreservation'],
  inject: ['publishingDatabase','publishingAgentAccess','publishingTransfers','publishingCollections'],
  apply(ctx) { ctx.provide('publishingPreservation', preservation(ctx)); },
  operations: defineOperations<PublishingAgent>()(ctx => ctx.publishingPreservation, {
    exportExactRelease: service => ({ body }, actor, channel) => {
      const input = body as { collection: string; release: string; request: string };
      return service.export(enrolled(actor, channel),input.collection,input.release,input.request);
    },
    queueKnowledgeBackup: service => ({ body }, actor, channel) => service.backup(enrolled(actor,channel),String((body as { request: string }).request)),
    getKnowledgeBackup: service => ({ path }, actor, channel) => service.backupStatus(enrolled(actor,channel),String(path.job)),
    verifyKnowledgeArchive: service => ({ path }, actor, channel) => service.verifyArchive(enrolled(actor,channel),String(path.archive)),
    readKnowledgeArchive: service => ({ path,query }, actor, channel) => service.read(enrolled(actor,channel),String(path.archive),Number(query.offset)),
    uploadKnowledgeArchive: service => ({ path,body }, actor, channel) => {
      const input = body as { offset: number; totalBytes: number; data: string };
      return service.upload(enrolled(actor,channel),String(path.archive),input.offset,input.totalBytes,input.data);
    },
    getKnowledgeRestoreDestination: service => (_input, actor, channel) => service.destination(enrolled(actor,channel)),
    stageKnowledgeRestore: service => ({ body }, actor, channel) => service.stage(enrolled(actor,channel),body as Parameters<typeof service.stage>[1]),
    getKnowledgeRestoreStatus: service => ({ path }, actor, channel) => service.status(enrolled(actor,channel),String(path.review)),
    commitKnowledgeRestore: service => ({ path,body }, actor, channel) =>
      service.commit(enrolled(actor,channel),String(path.review),(body as { digest: string }).digest),
    verifyKnowledgeRestore: service => ({ path }, actor, channel) => service.verifyRestore(enrolled(actor,channel),String(path.review)),
  }),
});
