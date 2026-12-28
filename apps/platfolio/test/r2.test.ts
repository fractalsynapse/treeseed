import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import type { KnowledgeArtifact } from '../plugin/catalog.ts';
import { KnowledgeArtifactMismatch, r2KnowledgeStorage } from '../plugin/r2.ts';

test('R2 writes once and verifies the exact XML on retries and reads', async t => {
  const xml = Buffer.from('<collection>Red cedar</collection>');
  const artifact: KnowledgeArtifact = {
    listingId: 'listing', releaseId: 'release',
    descriptor: {
      sourceInstallationId: 'source', sourceCollectionId: 'collection', sourceReleaseId: 'release',
      citation: 'https://source.example/read/release', format: 'treeseed-collection-xml/1', reuseTerms: 'CC BY 4.0',
      sha256: createHash('sha256').update(xml).digest('hex'), bytes: xml.length, editions: [],
    },
  };
  let saved: Buffer | undefined;
  let putAttempts = 0;
  const server = createServer(async (req, res) => {
    assert.match(req.url ?? '', /^\/private-exports\/knowledge\/[a-f0-9]{64}\/[a-f0-9]{64}\/[a-f0-9]{64}\.xml$/);
    assert.match(req.headers.authorization ?? '', /^AWS4-HMAC-SHA256 /);
    if (req.method === 'PUT') {
      putAttempts++;
      assert.equal(req.headers['if-none-match'], '*');
      assert.equal(req.headers['x-amz-content-sha256'], artifact.descriptor.sha256);
      const chunks: Buffer[] = [];
      for await (const data of req) chunks.push(data as Buffer);
      if (saved !== undefined) return res.writeHead(412).end();
      saved = Buffer.concat(chunks);
      return res.writeHead(200).end();
    }
    assert.equal(req.method, 'GET');
    return res.writeHead(200).end(saved);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address();
  assert(address && typeof address === 'object');
  const storage = r2KnowledgeStorage('test-hub', {
    'r2-endpoint': 'http://127.0.0.1:' + address.port,
    'r2-bucket': 'private-exports',
    'r2-access-key-id': 'test-access-key',
    'r2-secret-access-key': 'test-secret-key',
  });

  await assert.rejects(storage.stage(artifact, Buffer.from('altered')), KnowledgeArtifactMismatch);
  assert.equal(putAttempts, 0);
  const location = await storage.stage(artifact, xml);
  assert.deepEqual(await storage.stage(artifact, xml), location);
  assert.deepEqual(await storage.read({ ...artifact, location }), xml);
  assert.equal(putAttempts, 2);
  saved = Buffer.from('<collection>Red maple</collection>');
  await assert.rejects(storage.stage(artifact, xml), KnowledgeArtifactMismatch);
  await assert.rejects(storage.read({ ...artifact, location }), KnowledgeArtifactMismatch);
  saved = Buffer.concat([xml, Buffer.from('extra')]);
  await assert.rejects(storage.read({ ...artifact, location }), KnowledgeArtifactMismatch);
  await assert.rejects(storage.read({ ...artifact, location: { ...location, key: 'another/release.xml' } }), KnowledgeArtifactMismatch);
});
