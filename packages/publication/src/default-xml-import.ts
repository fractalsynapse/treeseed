import { definePlugin } from '../../sdk/src/sdk.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import { validBrowserCsrf } from '../../access/src/session-tokens.ts';
import { knowledgeFileLimits, KnowledgeFileError } from '../../knowledge/src/xml/read.ts';
import type { XmlImportPolicy } from '../../knowledge/src/xml/import-operations.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';

type Principal = Actor & { csrfToken: string; capabilities: string[] };
type Proof = { actor: Principal; teamId: string | null };
const unavailable = () => new PublishingError(404, 'Transfer review unavailable.');

async function xmlUpload(source: ReadableStream<Uint8Array>, limit: number) {
  const stream = source.getReader();
  const chunks: BlobPart[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await stream.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > limit) {
        await stream.cancel();
        throw new KnowledgeFileError(413, 'The XML file exceeds the import size limit.');
      }
      chunks.push(Uint8Array.from(chunk.value));
    }
  } finally {
    stream.releaseLock();
  }
  return new File(chunks, 'knowledge.xml', { type: 'application/xml' });
}

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  inject: ['publishingTransfers'],
  provides: ['xmlImportPolicy'],
  apply(ctx) {
    const transfers = ctx.publishingTransfers;
    async function summary(proof: Proof, id: string) {
      const row = await transfers.getReview(proof.actor, id);
      return { importId: row.id, groupId: row.group_id, sha256: row.sha256, expiresAt: row.expires_at.toISOString(),
        state: row.receipt ? 'committed' : 'review', kind: row.payload?.kind ?? row.receipt?.kind };
    }
    const policy: XmlImportPolicy<Proof, Principal> = {
      revisionHeader: 'If-Match', unavailable,
      async readProof(input, actor) {
        if (!actor) return null;
        const teamId = typeof input.query.teamId === 'string' ? input.query.teamId : null;
        return { actor, teamId };
      },
      async writeProof(input, actor) {
        const proof = await this.readProof(input, actor);
        if (!proof || !validBrowserCsrf(proof.actor.csrfToken, typeof input.header['X-CSRF-Token'] === 'string' ? input.header['X-CSRF-Token'] : null)) {
          throw unavailable();
        }
        return proof;
      },
      async stage(proof, _revision, key, source) {
        if (!proof.teamId && !proof.actor.administrator || proof.teamId && !proof.actor.capabilities.includes('knowledge:draft')) throw unavailable();
        const upload = await xmlUpload(source, proof.teamId ? knowledgeFileLimits.document : knowledgeFileLimits.archive);
        return summary(proof, await transfers.review(proof.actor, upload, proof.teamId, '', key));
      },
      read: summary,
      async commit(proof, id, _key, body) {
        if (!body || typeof body !== 'object' || !('sha256' in body) || typeof body.sha256 !== 'string') {
          throw new PublishingError(422, 'Confirm the reviewed XML checksum.');
        }
        const mode = 'mode' in body && typeof body.mode === 'string' ? body.mode : '';
        return transfers.confirm(proof.actor, id, body.sha256, mode);
      },
      async receipt(proof, id) {
        if (!proof) throw unavailable();
        const { receipt } = await transfers.getReview(proof.actor, id);
        if (!receipt) throw unavailable();
        return receipt;
      },
    };
    ctx.provide('xmlImportPolicy', policy as unknown as typeof ctx.xmlImportPolicy);
  },
});
