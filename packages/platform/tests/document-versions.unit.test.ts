import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoolClient } from 'pg';
import { documentVersions, type EditionRow } from '../src/documents.ts';

test('the version index excludes private editions before exact selection, paging and comparison', () => {
  type Edition = { id: string; number: number; parent_version_id: string | null; visible: boolean };
  const book = { id: 'book-a' };
  const rows: EditionRow<typeof book, Edition>[] = [
    { book, edition: { id: 'private', number: 3, parent_version_id: 'current', visible: false },
      effective_at: null, decision_id: null, effective_by_cutoff: false, governs_at_cutoff: false },
    { book, edition: { id: 'current', number: 2, parent_version_id: 'first', visible: true },
      effective_at: new Date('2026-12-01T00:00:00Z'), decision_id: null, effective_by_cutoff: true, governs_at_cutoff: true },
    { book, edition: { id: 'first', number: 1, parent_version_id: null, visible: true },
      effective_at: new Date('2026-11-01T00:00:00Z'), decision_id: null, effective_by_cutoff: true, governs_at_cutoff: false },
  ];
  const index = documentVersions.indexDocumentVersions(rows, {
    allowBook: () => true,
    projectEdition: ({ edition }) => edition.visible ? edition : undefined,
  });
  const exact = (id: string) => index.exact(book.id, id);
  assert.equal(exact('private'), undefined);
  assert.equal(index.effective(book.id)?.id, 'current');
  assert.deepEqual(documentVersions.pageDocumentVersions(index.history(book.id), 1, Infinity),
    { items: [exact('current')], nextNumber: 2 });
  assert.equal(documentVersions.readVersionComparison(exact, 'current')?.base?.id, 'first');
  assert.equal(documentVersions.readVersionComparison(exact, 'current', 'private'), undefined);
});

test('a stale base is rejected before content preparation or database mutation', async () => {
  const transaction = {
    query() { assert.fail('A stale version reached the database.'); },
  } as unknown as PoolClient;
  await assert.rejects(documentVersions.saveDocumentVersion(transaction, {
    documentId: 'book-a', baseVersionId: 'old', currentVersionId: 'new',
    invalidBase: current => new Error(`Stale base. Current version is ${current}.`),
    prepare() { assert.fail('A stale version reached the product preparation hook.'); },
  }), /Stale base\. Current version is new/);
});
