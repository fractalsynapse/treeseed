import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { KnowledgePublicationInput } from '@platfolio/plugin-sdk/runtime-integration';
import { editionRecords } from '../../../packages/knowledge/src/xml/edition-records.ts';
import { transferXml } from '../../../packages/knowledge/src/xml/transfer-format.ts';
import integration from '../plugin/index.ts';

const editions = [
  { id: 'edition-1', book_id: 'book-1', number: 2, title: 'Rivers', markdown: '# Rivers\r\nWater & land', related: null },
  { id: 'edition-2', book_id: 'book-2', number: 1, title: 'Trees', markdown: '# Trees\nCedar, oak', related: 'edition-1' },
];
const id = 'collection-release';
const title = 'Field notes';
const exported = transferXml('current_edition', id, '2025-01-01T00:00:00.000Z', 'TreeSeed public collection',
  editionRecords(editions, { id, title }));
const input: KnowledgePublicationInput = {
  title,
  summary: '',
  descriptor: {
    sourceInstallationId: 'source',
    sourceCollectionId: 'collection',
    sourceReleaseId: id,
    citation: 'https://source.example/library/field-notes/releases/' + id,
    reuseTerms: 'CC BY 4.0',
    format: 'treeseed-collection-xml/1',
    bytes: exported.bytes,
    sha256: exported.sha256,
    editions: editions.map(row => ({
      editionId: row.id, bookId: row.book_id, number: row.number, title: row.title,
      citation: 'https://source.example/library/field-notes/releases/' + id + '#' + row.id,
    })),
  },
};
const binding = integration()['knowledge-marketplace'];

test('projects all edition bytes in exact published collection order', async () => {
  assert.deepEqual(await binding.project(input, Buffer.from(exported.xml)), {
    ok: true, editions: editions.map(row => ({ editionId: row.id, markdown: row.markdown })),
  });
});

test('rejects reordered pins and mismatched release and artifact bytes', async () => {
  const wrongOrder = { ...input, descriptor: { ...input.descriptor, editions: [...input.descriptor.editions].reverse() } };
  const wrongRelease = { ...input, descriptor: { ...input.descriptor, sourceReleaseId: 'different-release' } };
  for (const altered of [wrongOrder, wrongRelease]) {
    assert.equal((await binding.project(altered, Buffer.from(exported.xml))).ok, false);
  }
  assert.equal((await binding.project(input, Buffer.from(exported.xml.replace('Water', 'Ocean')))).ok, false);
});

test('rejects a standalone edition export even with a matching checksum', async () => {
  const detached = transferXml('current_edition', id, '2025-01-01T00:00:00.000Z', 'TreeSeed public collection', editionRecords(editions));
  const descriptor = { ...input.descriptor, bytes: detached.bytes, sha256: detached.sha256 };
  assert.equal((await binding.project({ ...input, descriptor }, Buffer.from(detached.xml))).ok, false);
});
