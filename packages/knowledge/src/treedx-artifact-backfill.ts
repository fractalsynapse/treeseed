import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import type { Pool } from 'pg';
import { localArtifacts, type ArtifactStore } from './artifacts.ts';
import { treeDxArtifacts } from './treedx-artifacts.ts';
import type { TreeDxContentStorage } from './treedx-content-storage.ts';

async function* chunks(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) return;
      yield item.value;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function checksum(store: ArtifactStore, id: string) {
  const digest = createHash('sha256');
  for await (const chunk of chunks((await store.download(id)).stream)) digest.update(chunk);
  return digest.digest('hex');
}

export function artifactMaintenance(pool: Pool, storage: TreeDxContentStorage, repository: string, directory: string) {
  return async (args: readonly string[]) => {
    const { values: { kind, mode, after, limit } } = parseArgs({ args, options: {
      kind: { type: 'string' }, mode: { type: 'string', default: 'verify' },
      after: { type: 'string', default: '' }, limit: { type: 'string', default: '20' },
    } });
    const size = Number(limit);
    if ((kind !== 'md' && kind !== 'xml' && kind !== 'blob') ||
      (mode !== 'stage' && mode !== 'verify' && mode !== 'reverse') || !Number.isInteger(size) || size < 1 || size > 100) {
      throw new Error('Use --kind md|xml|blob [--mode stage|verify|reverse] [--after <artifact>] [--limit 1..100].');
    }
    const legacy = localArtifacts(directory, kind);
    const retained = treeDxArtifacts(pool, storage, repository, kind);
    const names = mode === 'reverse'
      ? (await pool.query<{ id: string }>(`SELECT id FROM tree_content_artifacts WHERE namespace=$1
          AND id COLLATE "C">$2::text COLLATE "C" ORDER BY id COLLATE "C" LIMIT $3`, [kind, after, size + 1])).rows.map(row => row.id)
      : (await readdir(directory)).filter(name => name.endsWith('.' + kind))
        .map(name => name.slice(0, -kind.length - 1)).filter(name => /^[A-Za-z0-9_-]+$/.test(name) && name > after).sort().slice(0, size + 1);
    const page = names.slice(0, size);
    const missing: string[] = [];
    for (const id of page) {
      const source = mode === 'reverse' ? retained : legacy;
      const dest = mode === 'reverse' ? legacy : retained;
      const expected = await checksum(source, id);
      if (mode === 'verify') {
        const saved = await pool.query('SELECT 1 FROM tree_content_artifacts WHERE namespace=$1 AND id=$2', [kind, id]);
        if (!saved.rowCount) { missing.push(id); continue; }
      } else if (mode === 'stage') await dest.write(id, chunks((await source.download(id)).stream));
      else {
        try { await checksum(dest, id); }
        catch (error) {
          if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
          await dest.write(id, chunks((await source.download(id)).stream));
        }
      }
      if (await checksum(dest, id) !== expected) throw new Error('Artifact checksum differs for ' + id);
    }
    console.log(JSON.stringify({ checked: page.length, missing, nextAfter: names.length > size ? page.at(-1) : null }));
    if (missing.length) process.exitCode = 1;
  };
}
