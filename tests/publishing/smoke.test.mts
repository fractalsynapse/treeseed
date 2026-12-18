import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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
  const library = await home.text();
  assert.match(library, /<h1>Published collections<\/h1>/);
  const logoPath = library.match(/<img class="brand-logo" src="([^"]+)"/)?.[1];
  const iconPath = library.match(/<link rel="icon" type="image\/png" href="([^"]+)"/)?.[1];
  assert.ok(logoPath);
  assert.equal(iconPath, logoPath);
  const logo = await read(logoPath);
  assert.equal(logo.status, 200);
  const suppliedLogo = await readFile(new URL('../../packages/ui/src/assets/treeseed-logo.png', import.meta.url));
  assert.deepEqual(Buffer.from(await logo.arrayBuffer()), suppliedLogo);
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
  const provider = await read(destination);
  assert.equal(provider.status, 200);
  const form = await provider.text();
  const providerLogo = form.match(/<img class="treeseed-logo" src="([^"]+)"/)?.[1];
  const providerIcon = form.match(/<link rel="icon" href="([^"]+)"/)?.[1];
  assert.ok(providerLogo);
  assert.ok(providerIcon);
  const [providerLogoAsset, providerIconAsset] = await Promise.all([providerLogo, providerIcon].map(path => read(new URL(path, destination))));
  assert.equal(providerLogoAsset.status, 200);
  assert.equal(providerIconAsset.status, 200);
  assert.deepEqual(Buffer.from(await providerLogoAsset.arrayBuffer()), suppliedLogo);
  assert.deepEqual(Buffer.from(await providerIconAsset.arrayBuffer()), await readFile(new URL('../../config/keycloak/themes/treeseed/login/resources/img/favicon.ico', import.meta.url)));
});
