import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import type { ArtifactStore } from './artifacts.ts';
import type { ContentPointer, TreeDxContentStorage } from './treedx-content-storage.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';

type Namespace = 'md' | 'xml' | 'blob';
type Saved = { locators: ContentPointer[]; bytes: number; checksum: string };
const maximum = 64 * 1024 * 1024;
const chunkSize = 1024 * 1024;
const unavailable = () => new PublishingError(503, 'The retained Knowledge export is unavailable.');

export function treeDxArtifacts(pool: Pool, storage: TreeDxContentStorage, repository: string, namespace: Namespace,
  legacy?: ArtifactStore): ArtifactStore {
  const valid = (id: string) => {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('Invalid export artifact identifier.');
    return id;
  };
  async function pointer(id: string) {
    const { rows: [row] } = await pool.query<Saved>('SELECT locators,bytes,checksum FROM tree_content_artifacts WHERE namespace=$1 AND id=$2',
      [namespace, valid(id)]);
    return row;
  }

  async function download(id: string) {
    const saved = await pointer(id);
    if (!saved) {
      if (legacy) return legacy.download(id);
      throw unavailable();
    }
    const first = saved.locators[0];
    if (!first) throw unavailable();
    const initialBytes = await storage.read(first);
    const digest = createHash('sha256');
    let offset = 0;
    let size = 0;
    const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
      async pull(controller) {
        const next = saved.locators[offset++];
        if (!next) {
          if (size !== saved.bytes || digest.digest('hex') !== saved.checksum) throw unavailable();
          controller.close();
          return;
        }
        const bytes = offset === 1 ? initialBytes : await storage.read(next);
        digest.update(bytes);
        size += bytes.length;
        controller.enqueue(Uint8Array.from(bytes));
      },
    });
    return { size: saved.bytes, stream };
  }

  return {
    async write(id, content) {
      valid(id);
      const digest = createHash('sha256');
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of content) {
        const bytes = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk);
        size += bytes.length;
        if (size > maximum) throw new PublishingError(400, 'The export exceeds the retained artifact limit.');
        digest.update(bytes);
        chunks.push(bytes);
      }
      const checksum = digest.digest('hex');
      const exact = Buffer.concat(chunks, size);
      const files = Array.from({ length: Math.max(1, Math.ceil(size / chunkSize)) }, (_, index) => ({
        path: 'chunks/' + String(index).padStart(4, '0') + '.bin', bytes: exact.subarray(index * chunkSize, (index + 1) * chunkSize),
      }));
      const locators = await storage.stage(repository, JSON.stringify(['retained-artifact', namespace, id]), files);
      const result = await pool.query(`INSERT INTO tree_content_artifacts AS a (namespace,id,locators,checksum,bytes)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT (namespace,id) DO UPDATE SET locators=a.locators
        WHERE a.checksum=excluded.checksum AND a.bytes=excluded.bytes`,
      [namespace, id, JSON.stringify(locators), checksum, size]);
      if (!result.rowCount) throw new PublishingError(409, 'Different content already occupies the retained export identifier.');
      return checksum;
    },
    async promote(from, to) {
      const saved = await pointer(from);
      if (!saved) throw unavailable();
      const inserted = await pool.query(`INSERT INTO tree_content_artifacts AS a (namespace,id,locators,checksum,bytes)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT (namespace,id) DO UPDATE SET locators=a.locators
        WHERE a.checksum=excluded.checksum AND a.bytes=excluded.bytes`,
      [namespace, valid(to), JSON.stringify(saved.locators), saved.checksum, saved.bytes]);
      if (!inserted.rowCount) throw new PublishingError(409, 'Different content already occupies the retained export identifier.');
    },
    async remove(id) { await pool.query('DELETE FROM tree_content_artifacts WHERE namespace=$1 AND id=$2', [namespace, valid(id)]); },
    async read(id) {
      const { stream } = await download(id);
      return Buffer.from(await new Response(stream).arrayBuffer()).toString('utf8');
    },
    download,
  };
}
