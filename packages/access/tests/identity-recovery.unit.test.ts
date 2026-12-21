import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freshAuthentication } from '../src/identity-recovery.ts';

test('provider proof requires a signed authentication time inside the fresh intent window', () => {
  const issued = new Date('2026-12-05T14:00:00.530Z');
  const now = new Date('2026-12-05T14:00:30.000Z');
  const start = Math.floor(issued.getTime() / 1000);
  assert.equal(freshAuthentication(start, issued, now), true);
  assert.equal(freshAuthentication(start - 1, issued, now), false);
  assert.equal(freshAuthentication(start + 31, issued, now), false);
  assert.equal(freshAuthentication(String(start), issued, now), false);
  assert.equal(freshAuthentication(undefined, issued, now), false);
  assert.equal(freshAuthentication(start + 599, issued, new Date(issued.getTime() + 601_000)), false);
});
