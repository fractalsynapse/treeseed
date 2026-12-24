import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { Pool } from 'pg';
import { getRequestListener } from '@hono/node-server';
import type integrationFactory from '../plugin/index.ts';
import type { KnowledgeLocation, KnowledgePublicationInput, KnowledgeReceipt } from '../plugin/catalog.ts';
import { editionRecords } from '../../../packages/knowledge/src/xml/edition-records.ts';
import { transferXml } from '../../../packages/knowledge/src/xml/transfer-format.ts';
import { r2KnowledgeStorage } from '../plugin/r2.ts';

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error('Set ' + name + ' for the disposable Knowledge rehearsal.');
  return value;
}

function loopback(name: string) {
  const value = required(name);
  assert(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(value).hostname));
  return value;
}

async function loadPack(name: string) {
  const { default: factory } = await import(pathToFileURL(required(name)).href) as { default: typeof integrationFactory };
  return factory;
}

test('packed catalog backfills exact TreeDX releases and serves new exports from R2 with PostgreSQL search', async t => {
  const current = await loadPack('KNOWLEDGE_TEST_PACK');
  const legacy = await loadPack('KNOWLEDGE_TEST_LEGACY_PACK');
  const databaseUrl = loopback('KNOWLEDGE_TEST_DATABASE');
  const schema = 'catalog_' + randomUUID().replaceAll('-', '') + 'deadbeef';
  const admin = new Pool({ connectionString: databaseUrl });
  await admin.query('CREATE SCHEMA ' + schema);
  t.after(async () => {
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  });
  const database = new URL(databaseUrl);
  database.searchParams.set('options', '-csearch_path=' + schema);
  const pool = new Pool({ connectionString: database.href });
  t.after(() => pool.end());
  const context = { installationId: 'isolated-r2-rehearsal', settings: { 'database-url': database.href } };
  const r2 = {
    'r2-endpoint': loopback('KNOWLEDGE_TEST_R2'),
    'r2-bucket': required('KNOWLEDGE_TEST_R2_BUCKET'),
    'r2-access-key-id': required('KNOWLEDGE_TEST_R2_KEY'),
    'r2-secret-access-key': required('KNOWLEDGE_TEST_R2_SECRET'),
  };
  const treeDx = { origin: loopback('PLATFOLIO_KNOWLEDGE_TEST_TREEDX_ORIGIN'), token: required('PLATFOLIO_KNOWLEDGE_TEST_TREEDX_TOKEN') };
  const oldPlugin = await legacy({ ...context, settings: { ...context.settings, 'treedx-origin': treeDx.origin, 'treedx-token': treeDx.token } });
  let oldOpen = true;
  t.after(() => oldOpen ? oldPlugin.dispose() : undefined);
  await oldPlugin.ready();
  const plugin = await current({ ...context, settings: { ...context.settings, ...r2 } });
  t.after(() => plugin.dispose());

  const grants = '/teams/fixture-team';
  const source = 'https://offline-treeseed.example.invalid';
  let authorization = 'Bearer fixture-team-owner';
  type Plugin = typeof plugin;
  async function call(app: Plugin, path: string, expected: number, method = 'GET', data?: object | Buffer) {
    const publisher = path.startsWith(grants);
    const url = new URL(path, 'https://platfolio.example.invalid');
    const response = await app['marketplace-catalog'].handle({
      path: url.pathname, authorizeTeamOwner: async () => authorization === 'Bearer fixture-team-owner' ? 200 : 403,
      request: new Request(url, {
        method,
        headers: {
          ...(publisher ? { Authorization: authorization } : {}),
          'Idempotency-Key': randomUUID(),
          ...(data ? { 'Content-Type': Buffer.isBuffer(data) ? 'application/xml' : 'application/json' } : {}),
        },
        ...(data ? { body: Buffer.isBuffer(data) ? Uint8Array.from(data) : JSON.stringify(data) } : {}),
      }),
    });
    assert.equal(response.status, expected, response.ok ? undefined : await response.clone().text());
    return response;
  }
  const grant = await (await call(oldPlugin, grants + '/knowledge-publisher-grants', 201, 'POST',
    { sourceInstallationId: 'tree-hub-a', sourceOrigin: source })).json() as { credential: string };
  authorization = 'Bearer ' + grant.credential;

  async function publish(app: Plugin, id: string, keyword: string) {
    const row = { id: 'edition-' + id, book_id: 'field-notes', number: 1, title: 'Field notes',
      markdown: '# Field notes\r\n\nWe found ' + keyword + ' near the bank & oak.', related: null };
    const exported = transferXml('current_edition', id, '2026-12-24T00:00:00.000Z', 'TreeSeed public collection',
      editionRecords([row], { id, title: row.title }));
    const xml = Buffer.from(exported.xml);
    const input: KnowledgePublicationInput = {
      title: row.title, summary: 'Knowledge fixture',
      descriptor: {
        sourceInstallationId: 'tree-hub-a', sourceCollectionId: 'field-notes', sourceReleaseId: id,
        citation: source + '/read/field-notes/' + id, format: 'treeseed-collection-xml/1',
        bytes: exported.bytes, sha256: exported.sha256, reuseTerms: 'CC BY 4.0',
        editions: [{ editionId: row.id, bookId: row.book_id, title: row.title, number: row.number,
          citation: source + '/read/field-notes/' + id + '#' + row.id }],
      },
    };
    const receipt = await (await call(app, grants + '/knowledge-publications', 201, 'POST', input)).json() as KnowledgeReceipt;
    const artifact = '/knowledge/' + receipt.listingId + '/releases/' + receipt.releaseId + '/artifact';
    await call(app, grants + '/knowledge-publications/' + receipt.id + '/artifact', 202, 'PUT', xml);
    await call(app, artifact, 404);
    await app['marketplace-catalog'].reconcile?.();
    assert.deepEqual(Buffer.from(await (await call(app, artifact, 200)).arrayBuffer()), xml);
    return { receipt, artifact, input, xml };
  }

  const withdrawn = await publish(oldPlugin, 'legacy-withdrawn', 'stonecrop');
  const previous = await publish(oldPlugin, 'legacy-published', 'riverbank');
  await call(oldPlugin, grants + '/knowledge-releases/' + withdrawn.receipt.releaseId + '/withdrawal', 204, 'PUT');
  await oldPlugin.dispose();
  oldOpen = false;

  await assert.rejects(plugin.ready(), /Backfill the retained Knowledge exports/);
  const directory = await mkdtemp(join(tmpdir(), 'knowledge-r2-settings-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'catalog.json');
  await writeFile(file, JSON.stringify({ installationId: context.installationId, schema, databaseUrl, r2, treeDx }), { mode: 0o600 });
  const script = fileURLToPath(new URL('../maintenance/backfill-r2.ts', import.meta.url));
  async function backfill(...flags: string[]) {
    const { stdout } = await promisify(execFile)(process.execPath, [script, ...flags, file]);
    return JSON.parse(stdout);
  }
  assert.deepEqual(await backfill(), { mode: 'verify', legacy: 2, migrated: 0, verified: 0 });
  assert.deepEqual(await backfill('--apply'), { mode: 'apply', legacy: 2, migrated: 2, verified: 0 });
  assert.deepEqual(await backfill('--apply'), { mode: 'apply', legacy: 0, migrated: 0, verified: 2 });
  await plugin.ready();

  const migrated = await pool.query<{ id: string; release_id: string; location: KnowledgeLocation; legacy_tree_location: object | null }>(
    'SELECT id, release_id, location, legacy_tree_location FROM knowledge_publications');
  assert(migrated.rows.every(row => row.location.backend === 'r2' && row.legacy_tree_location));
  assert.equal((await pool.query('SELECT * FROM knowledge_release_editions')).rowCount, 2);
  const storage = r2KnowledgeStorage(context.installationId, r2);
  for (const exportRow of [withdrawn, previous]) {
    const { listingId, releaseId } = exportRow.receipt;
    const row = migrated.rows.find(row => row.release_id === releaseId)!;
    assert.deepEqual(await storage.read({ listingId, releaseId, descriptor: exportRow.input.descriptor, location: row.location }), exportRow.xml);
  }
  await call(plugin, withdrawn.artifact, 404);
  await call(plugin, '/knowledge/search?q=stonecrop&releaseId=' + withdrawn.receipt.releaseId, 404);
  const indexed = await (await call(plugin, '/knowledge/search?q=RIVERB', 200)).json() as { items: { edition: { editionId: string } }[] };
  assert.deepEqual(indexed.items.map(hit => hit.edition.editionId), ['edition-legacy-published']);
  const latest = await publish(plugin, 'r2-published', 'sandbar');
  assert.equal(latest.receipt.listingId, previous.receipt.listingId);
  const global = await (await call(plugin, '/knowledge/search?q=riverbank', 200)).json() as { items: unknown[] };
  assert.deepEqual(global.items, []);
  const pinned = await (await call(plugin, '/knowledge/search?q=riverbank&releaseId=' + previous.receipt.releaseId, 200)).json() as { items: unknown[] };
  assert.equal(pinned.items.length, 1);
  await call(plugin, grants + '/knowledge-releases/' + latest.receipt.releaseId + '/withdrawal', 204, 'PUT');
  await call(plugin, latest.artifact, 404);
  const absent = await (await call(plugin, '/knowledge/search?q=sandbar', 200)).json() as { items: unknown[] };
  assert.deepEqual(absent.items, []);
  const frontmatter = await (await call(plugin, '/knowledge/search?q=hiddenfrontmatter', 200)).json() as { items: unknown[] };
  assert.deepEqual(frontmatter.items, []);

  const roundtripPath = process.env.KNOWLEDGE_TEST_TREESEED_ROUNDTRIP;
  if (roundtripPath) {
    const prefix = '/api/v2/marketplace/catalogs/treeseed';
    const server = createServer(getRequestListener(request => {
      const url = new URL(request.url);
      if (!url.pathname.startsWith(prefix + '/')) return new Response(null, { status: 404 });
      const init = { method: request.method, headers: request.headers, body: request.body,
        duplex: 'half' as const, signal: request.signal };
      return plugin['marketplace-catalog'].handle({
        request: new Request(request.url, init), path: url.pathname.slice(prefix.length), authorizeTeamOwner: async () => 403,
      });
    }, { overrideGlobalObjects: false }));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
    const address = server.address();
    assert(address && typeof address === 'object');
    const roundtrip = await import(pathToFileURL(roundtripPath).href) as {
      exercise(config: { origin: string; teamId: string; credential: string }): Promise<void>;
    };
    let running: Promise<void> | undefined;
    let reconcileError: unknown;
    const worker = setInterval(() => {
      running ??= plugin['marketplace-catalog'].reconcile?.()
        .catch(error => { reconcileError ??= error; })
        .finally(() => { running = undefined; });
    }, 200);
    try {
      await roundtrip.exercise({ origin: 'http://127.0.0.1:' + address.port, teamId: 'fixture-team', credential: grant.credential });
      assert.equal(reconcileError, undefined);
    } finally {
      clearInterval(worker);
      await running;
    }
  }
});
