import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { historicalFiles } from '../src/xml/archive-files.ts';
import { xmlHeader } from '../src/xml/format.ts';
import { publishingXmlFormat } from '../src/xml/transfer-format.ts';
import { localArtifacts } from '../src/artifacts.ts';
import { readKnowledgeFile } from '../src/xml/read.ts';

test('a Historical knowledge recipe restores exact XML across binary stream boundaries', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'publishing-historical-'));
  try {
    const files = await historicalFiles(directory);
    const payload = Buffer.alloc(196611);
    for (let position = 0; position < payload.length; position++) payload[position] = position % 251;
    const sha256 = await files.storeContent([payload]);
    const prefixDigest = await files.storeContent(xmlHeader(publishingXmlFormat, {
      id: 'backup_one', profile: 'historical_knowledge', asOf: '2026-12-13T15:30:00.000Z',
    }, 'Publishing workspace'));
    const recipe = { prefixDigest, blobs: [{ sha256, mediaType: 'text/markdown' }] };
    const saved = await files.writeBackup('backup_one', recipe);
    assert.equal(await files.verify(recipe, saved.sha256), true);
    assert.equal(await files.verify(recipe, '0'.repeat(64)), false);
    assert.equal(await files.install('backup_restored', 'application/xml', saved.sha256, recipe), saved.bytes);
    const store = localArtifacts(directory, 'xml');
    const archive = await readKnowledgeFile((await store.download('backup_restored')).stream, publishingXmlFormat, ['historical_knowledge']);
    assert.equal(archive.profile, 'historical_knowledge');
    if (archive.profile === 'historical_knowledge') {
      assert.equal(archive.blobs.length, 1);
      assert.deepEqual(Buffer.from(archive.blobs[0].text, 'base64'), payload);
    }
    assert.equal(await store.read('backup_restored'), await store.read('backup_one'));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
