import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listCursor } from '../src/scoped-query.ts';

test('library cursors round trip under the same scope and reject tampering', () => {
  const codec = listCursor('isolated-test-key', 'workspace:participant:strategies');
  const last = { title: 'Supplier strategy 04', id: 'doc_supplier_strategy_04' };
  const cursor = codec.encode(last);
  assert.deepEqual(codec.decode(cursor), last);
  assert.throws(() => listCursor('isolated-test-key', 'workspace:other:strategies').decode(cursor), /does not match/);
  assert.throws(() => codec.decode(`${cursor}.suffix`), /does not match/);
  assert.throws(() => codec.decode(`a${cursor}`), /does not match/);
});
