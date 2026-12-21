import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { localArtifacts } from '../src/artifacts.ts';

test('an interrupted write exposes no partial file and a successful retry yields exact bytes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'teamseed-exports-'));
  const artifacts = localArtifacts(directory);
  function* interrupted() {
    yield 'incomplete';
    throw new Error('interrupted stream');
  }
  try {
    await assert.rejects(artifacts.write('pack_test', interrupted()), /interrupted stream/);
    assert.deepEqual(await readdir(directory), []);
    const source = ['# Exact edition\n', 'Verified UTF-8: café.\n'];
    const checksum = await artifacts.write('pack_test', source);
    assert.equal(checksum, createHash('sha256').update(source.join('')).digest('hex'));
    assert.equal(await artifacts.read('pack_test'), source.join(''));
    const { stream, size } = await artifacts.download('pack_test');
    assert.equal(size, Buffer.byteLength(source.join('')));
    assert.equal(await new Response(stream).text(), source.join(''));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('XML snapshot files preserve their exact digest independently of retained Markdown packs', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'teamseed-xml-exports-'));
  const markdown = localArtifacts(directory);
  const xml = localArtifacts(directory, 'xml');
  const id = 'saved_edition';
  const bytes = '<?xml version="1.0"?>\n<record>café</record>\n';
  try {
    await markdown.write(id, ['# An earlier saved pack\n']);
    const digest = await xml.write(id, [bytes]);
    await assert.rejects(xml.write(id, ['<record>Different bytes</record>']), { code: 'EEXIST' });
    const file = await xml.download(id);
    assert.equal(file.size, Buffer.byteLength(bytes));
    assert.equal(await new Response(file.stream).text(), bytes);
    assert.equal(digest, createHash('sha256').update(bytes).digest('hex'));
    assert.equal(await markdown.read(id), '# An earlier saved pack\n');
    assert.deepEqual((await readdir(directory)).sort(), [id + '.md', id + '.xml']);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
