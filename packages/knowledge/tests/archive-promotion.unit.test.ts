import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { localArtifacts } from '../src/artifacts.ts';
import { historicalFiles } from '../src/xml/archive-files.ts';

test('an interrupted archive promotion can reuse valid saved bytes and retry the remaining files', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'treeseed-archive-promotion-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const files = await historicalFiles(directory);
  const markdown = localArtifacts(directory);
  const xml = localArtifacts(directory, 'xml');
  const saved = await files.storeContent(['# Saved document\n']);
  const snapshot = await files.storeContent(['<knowledge/>\n']);

  await files.install('export', 'text/markdown', saved);
  await xml.write('snapshot', ['wrong destination bytes']);
  await assert.rejects(files.install('snapshot', 'application/xml', snapshot), /different artifact already occupies/);
  assert.equal(await markdown.read('export'), '# Saved document\n');
  assert.equal(await xml.read('snapshot'), 'wrong destination bytes');
  assert.ok((await readdir(directory)).every(name => !name.endsWith('.pending') && !name.startsWith('xml_install_')));

  await xml.remove('snapshot');
  await files.install('export', 'text/markdown', saved);
  await files.install('snapshot', 'application/xml', snapshot);
  assert.equal(await xml.read('snapshot'), '<knowledge/>\n');
});
