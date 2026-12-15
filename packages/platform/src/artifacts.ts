import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { link, open, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export function localArtifacts(directory: string, extension: 'md' | 'xml' | 'blob' = 'md') {
  function artifact(id: string) {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('Invalid export artifact identifier.');
    return join(directory, `${id}.${extension}`);
  }

  return {
    async write(id: string, content: Iterable<string | Uint8Array> | AsyncIterable<string | Uint8Array>) {
      const path = artifact(id);
      const staging = join(directory, `.${id}.${randomUUID()}.pending`);
      const digest = createHash('sha256');
      const hash = new Transform({ transform(chunk: Buffer, _encoding, done) { digest.update(chunk); done(null, chunk); } });
      try {
        await pipeline(Readable.from(content), hash, createWriteStream(staging, { flags: 'wx', mode: 0o600, flush: true }));
        await link(staging, path);
        const parent = await open(directory, 'r');
        try { await parent.sync(); } finally { await parent.close(); }
        return digest.digest('hex');
      } finally {
        await rm(staging, { force: true });
      }
    },
    async promote(from: string, to: string) {
      try { await link(artifact(from), artifact(to)); }
      catch (error) {
        if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') throw error;
      }
      const parent = await open(directory, 'r');
      try { await parent.sync(); } finally { await parent.close(); }
    },
    async remove(id: string) { await rm(artifact(id), { force: true }); },
    async read(id: string) { return readFile(artifact(id), 'utf8'); },
    async download(id: string) {
      const file = await open(artifact(id), 'r');
      try {
        const { size } = await file.stat();
        const stream = Readable.toWeb(file.createReadStream()) as ReadableStream<Uint8Array<ArrayBuffer>>;
        return { size, stream };
      } catch (error) {
        await file.close();
        throw error;
      }
    },
  };
}

export type ArtifactStore = ReturnType<typeof localArtifacts>;
