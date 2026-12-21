import assert from 'node:assert/strict';

const origin = process.argv[2];
assert(origin);
const response = await fetch(new URL('/readyz', origin), { signal: AbortSignal.timeout(10_000) });
assert.equal(response.status, 503);
assert.deepEqual(await response.json(), { status: 'unavailable' });
