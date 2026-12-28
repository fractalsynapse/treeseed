import { createHash } from 'node:crypto';
import { mkdir, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { localArtifacts, type ArtifactStore } from '../artifacts.ts';
import { xmlId } from './snapshots.ts';
import { xmlText } from './format.ts';
const shaPattern = /^[0-9a-f]{64}$/;

export type BlobRef = { sha256: string; mediaType: string };
export type BackupRecipe = { prefixDigest: string; blobs: BlobRef[] };
export type HistoricalFiles = Awaited<ReturnType<typeof historicalFiles>>;
const mediaType = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/;

export function validBlobRef(value: unknown): value is BlobRef {
  if (!value || typeof value !== 'object') return false;
  const { sha256, mediaType: type } = value as BlobRef;
  return typeof sha256 === 'string' && shaPattern.test(sha256) && typeof type === 'string' && mediaType.test(type);
}

async function* chunks(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) return;
      yield Buffer.from(item.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function* base64(stream: ReadableStream<Uint8Array>) {
  let spill = Buffer.alloc(0);
  for await (const chunk of chunks(stream)) {
    const bytes = spill.length ? Buffer.concat([spill, chunk]) : chunk;
    const boundary = bytes.length - bytes.length % 3;
    if (boundary) yield bytes.subarray(0, boundary).toString('base64');
    spill = Buffer.from(bytes.subarray(boundary));
  }
  if (spill.length) yield spill.toString('base64');
}

export async function historicalFiles(directory: string, retained?: {
  markdown: ArtifactStore; xml: ArtifactStore; blobs: ArtifactStore;
  collect(retained: ReadonlySet<string>, olderThan: Date): Promise<void>;
}) {
  await mkdir(directory, { recursive: true });
  const store = retained?.blobs ?? localArtifacts(directory, 'blob');
  const legacy = retained?.markdown ?? localArtifacts(directory);
  const xml = retained?.xml ?? localArtifacts(directory, 'xml');
  async function storeContent(content: AsyncIterable<string | Uint8Array> | Iterable<string | Uint8Array>) {
    const temp = xmlId('content');
    try {
      const sha = await store.write(temp, content);
      await store.promote(temp, sha);
      return sha;
    } finally { await store.remove(temp); }
  }
  async function* render(recipe: BackupRecipe) {
    yield* chunks((await store.download(recipe.prefixDigest)).stream);
    for (const blob of recipe.blobs) {
      yield `<blob sha256="${blob.sha256}" mediaType="${xmlText(blob.mediaType)}">`;
      yield* base64((await store.download(blob.sha256)).stream);
      yield '</blob>\n';
    }
    yield '</knowledge>\n';
  }
  return {
    storeContent,
    async collect(keep: ReadonlySet<string>, olderThan: Date) {
      if (retained) return retained.collect(keep, olderThan);
      for (const filename of await readdir(directory)) {
        const id = filename.endsWith('.blob') ? filename.slice(0, -5) : '';
        if ((!shaPattern.test(id) && !/^xml_content_[a-f0-9-]+$/.test(id)) || keep.has(id)) continue;
        if ((await stat(join(directory, filename))).mtime < olderThan) await store.remove(id);
      }
    },
    async retainDownload(id: string, type: 'application/xml' | 'text/markdown', sha: string) {
      const artifact = type === 'application/xml' ? xml : legacy;
      const digest = await storeContent(chunks((await artifact.download(id)).stream));
      if (digest !== sha) throw new Error('A retained artifact does not match its saved checksum.');
      return { sha256: digest, mediaType: type };
    },
    async install(id: string, type: 'application/xml' | 'text/markdown', sha: string, recipe?: BackupRecipe) {
      const artifact = type === 'application/xml' ? xml : legacy;
      const temp = xmlId('install');
      try {
        const digest = await artifact.write(temp, recipe ? render(recipe) : chunks((await store.download(sha)).stream));
        if (digest !== sha) throw new Error('An archived artifact does not match its checksum.');
        const { size } = await artifact.download(temp).then(async ({ size, stream }) => { await stream.cancel(); return { size }; });
        await artifact.promote(temp, id);
        const existing = createHash('sha256');
        for await (const bytes of chunks((await artifact.download(id)).stream)) existing.update(bytes);
        if (existing.digest('hex') !== sha) throw new Error('A different artifact already occupies the restored identifier.');
        return size;
      } finally { await artifact.remove(temp); }
    },
    async writeBackup(id: string, recipe: BackupRecipe, maximumBytes = Infinity) {
      let bytes = 0;
      async function* content() {
        for await (const chunk of render(recipe)) {
          bytes += Buffer.byteLength(chunk);
          if (bytes > maximumBytes) throw new Error('The archive exceeds the restore size limit.');
          yield chunk;
        }
      }
      const sha256 = await xml.write(id, content());
      return { sha256, bytes };
    },
    async verify(recipe: BackupRecipe, expected: string) {
      const digest = createHash('sha256');
      for await (const chunk of render(recipe)) digest.update(chunk);
      return digest.digest('hex') === expected;
    },
  };
}

export function decodeArchiveBlob(encoded: string, invalid: (message: string) => Error) {
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded) throw invalid('An artifact uses invalid base64 encoding.');
  return bytes;
}

export function verifyArchiveBlob(encoded: string, sha256: string, invalid: (message: string) => Error) {
  const bytes = decodeArchiveBlob(encoded, invalid);
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw invalid('A retained artifact has an invalid checksum.');
  return bytes;
}

export async function storeArchiveBackup(files: HistoricalFiles, id: string,
  prefix: AsyncIterable<string | Uint8Array> | Iterable<string | Uint8Array>, retain: () => Promise<BlobRef[]>, maximumBytes?: number,
) {
  const recipe = { prefixDigest: await files.storeContent(prefix), blobs: await retain() };
  return { recipe, ...await files.writeBackup(id, recipe, maximumBytes) };
}
