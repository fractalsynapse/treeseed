import assert from 'node:assert/strict';
import test from 'node:test';

const address = process.env.TREESEED_ACCEPTANCE_ORIGIN;

test('the packaged application serves the published library and reaches the identity provider', { skip: !address }, async () => {
  const origin = new URL(address!);
  const read = (path: string | URL) => fetch(new URL(path, origin), { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
  const [readiness, home, catalog, theme, signIn] = await Promise.all([
    read('/readyz'), read('/'), read('/api/v1/collections'), read('/theme.css'), read('/auth/sign-in'),
  ]);
  assert.equal(readiness.status, 200);
  assert.deepEqual(await readiness.json(), { status: 'ready' });
  assert.equal(home.status, 200);
  assert.match(await home.text(), /<h1>Published collections<\/h1>/);
  assert.equal(catalog.status, 200);
  assert.deepEqual(await catalog.json(), []);
  assert.equal(theme.status, 200);
  assert.match(await theme.text(), /--surface/);
  assert.equal(signIn.status, 303);
  const destination = new URL(signIn.headers.get('location')!);
  assert.equal(destination.hostname, origin.hostname);
  assert.equal(destination.port, process.env.TREESEED_IDENTITY_PORT);
  assert.equal(destination.pathname, '/realms/treeseed/protocol/openid-connect/auth');
  assert.equal(destination.searchParams.get('redirect_uri'), new URL('/auth/callback', origin).href);
  assert.equal((await read(destination)).status, 200);
});
