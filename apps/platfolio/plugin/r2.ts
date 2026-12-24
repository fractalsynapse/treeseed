import { createHash } from 'node:crypto';
import { AwsClient } from 'aws4fetch';
import type { KnowledgeArtifact, KnowledgeDescriptor, KnowledgeStorage } from './catalog.ts';

const xmlType = 'application/xml';
const checksum = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

export class KnowledgeArtifactMismatch extends Error {
  constructor() {
    super('Retained Knowledge export differs from the reviewed XML');
  }
}

function verify(bytes: Buffer, descriptor: KnowledgeDescriptor) {
  if (bytes.length !== descriptor.bytes || checksum(bytes) !== descriptor.sha256) {
    throw new KnowledgeArtifactMismatch();
  }
  return bytes;
}

async function readExact(response: Response, descriptor: KnowledgeDescriptor) {
  const reader = response.body?.getReader();
  if (!reader) throw new KnowledgeArtifactMismatch();
  const bytes = Buffer.alloc(descriptor.bytes);
  let offset = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      if (next.value.length > bytes.length - offset) {
        await reader.cancel().catch(() => undefined);
        throw new KnowledgeArtifactMismatch();
      }
      bytes.set(next.value, offset);
      offset += next.value.length;
    }
  } finally {
    reader.releaseLock();
  }
  if (offset !== bytes.length) throw new KnowledgeArtifactMismatch();
  return verify(bytes, descriptor);
}

export function r2KnowledgeStorage(installationId: string, settings: Readonly<Record<string, string>>): KnowledgeStorage {
  const endpoint = settings['r2-endpoint'];
  const bucket = settings['r2-bucket'];
  const accessKeyId = settings['r2-access-key-id'];
  const secretAccessKey = settings['r2-secret-access-key'];

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error('Configure the private R2 endpoint, bucket, and object credentials for Knowledge.');
  }
  const base = new URL(endpoint);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (base.href !== base.origin + '/' || !(base.protocol === 'https:' || base.protocol === 'http:' && loopback) ||
      !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new Error('Configure an exact R2 origin and bucket name for Knowledge.');
  }
  const client = new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region: 'auto', retries: 0 });
  const prefix = '/' + bucket + '/knowledge/' + checksum(installationId) + '/';
  const objectKey = ({ listingId, releaseId, descriptor }: KnowledgeArtifact) =>
    checksum(JSON.stringify([listingId, releaseId])) + '/' + descriptor.sha256 + '.xml';
  const objectUrl = (key: string) => new URL(prefix + key, base);
  const options = () => ({ redirect: 'error' as const, signal: AbortSignal.timeout(15_000) });

  async function get(key: string, descriptor: KnowledgeDescriptor) {
    const response = await client.fetch(objectUrl(key), options());
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error('Could not read the retained Knowledge export');
    }
    return readExact(response, descriptor);
  }

  return {
    async stage(artifact, xml) {
      verify(xml, artifact.descriptor);
      const key = objectKey(artifact);
      const response = await client.fetch(objectUrl(key), {
        ...options(),
        method: 'PUT',
        headers: { 'Content-Type': xmlType, 'If-None-Match': '*', 'X-Amz-Content-Sha256': artifact.descriptor.sha256 },
        body: Uint8Array.from(xml),
      });
      await response.body?.cancel().catch(() => undefined);
      if (!response.ok && response.status !== 412) throw new Error('Could not retain the Knowledge export');
      await get(key, artifact.descriptor);
      return { backend: 'r2', key };
    },
    async read(artifact) {
      const key = objectKey(artifact);
      if (artifact.location.backend !== 'r2' || artifact.location.key !== key) throw new KnowledgeArtifactMismatch();
      return get(key, artifact.descriptor);
    },
  };
}
