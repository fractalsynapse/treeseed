import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';

const pack = process.env.TREESEED_TEST_TARBALL;
const version = process.env.TREESEED_TEST_VERSION;
const integrity = process.env.TREESEED_TEST_INTEGRITY;

test('an independent npm consumer replaces a service and page and adds a contracted operation', { skip: !pack && !version, timeout: 120_000 }, async t => {
  const project = await mkdtemp(join(tmpdir(), 'treeseed-consumer-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  const write = (name: string, value: string | object) =>
    writeFile(join(project, name), typeof value === 'string' ? value : JSON.stringify(value));
  await write('package.json', { name: 'treeseed-derivative-fixture', private: true, type: 'module' });
  const dependency = version ? `@fractalsynapse/treeseed@${version}` : resolve(pack!);
  execFileSync('npm', ['install', '--save-exact', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-online',
    '--registry', 'https://registry.npmjs.org/', dependency, 'astro@7.4.14', '@astrojs/node@11.1.15'], { cwd: project });
  if (version) {
    assert.ok(integrity, 'Registry installs require the reviewed archive integrity.');
    const lock = JSON.parse(await readFile(join(project, 'package-lock.json'), 'utf8'));
    const installed = lock.packages['node_modules/@fractalsynapse/treeseed'];
    assert.equal(installed.version, version);
    assert.equal(installed.integrity, integrity);
  }

  await write('default.json', {
    id: 'default-provider', sdk: 1, entry: './default.ts', provides: ['greeting'],
  });
  await write('default.ts', 'throw new Error("The replaced provider was imported");');
  await write('base-page.json', {
    id: 'base-page', sdk: 1, entry: './empty.ts', routes: [{ id: 'home', pattern: '/', entrypoint: './default.astro' }],
  });
  await write('empty.ts', 'export default { mount() {} };');
  await write('default.astro', '<h1>Base reader</h1>');
  await write('replacement.json', {
    id: 'replacement', sdk: 1, entry: './replacement.ts', provides: ['greeting'],
    routes: [{ id: 'home', pattern: '/', entrypoint: './derived.astro' }],
  });
  await write('replacement.ts', `
    import { definePlugin } from '@fractalsynapse/treeseed/sdk';
    export default definePlugin({ mount(context) { context.provide('greeting', 'Derived service'); } });
  `);
  await write('derived.astro', `---
import EditionHeading from '@fractalsynapse/treeseed/ui/EditionHeading.astro';
---
<EditionHeading typeLabel="Collection" title="Derived reader" summary="An exact release">
  <a href="/greeting">Read the greeting</a>
</EditionHeading>`);
  await write('application.json', {
    id: 'app', sdk: 1, entry: './application.ts', requires: ['greeting'], provides: ['treeseedApplication'],
  });
  await write('application.ts', `
    import { definePlugin } from '@fractalsynapse/treeseed/sdk';
    import { loadContracts } from '@fractalsynapse/treeseed/contracts';
    import { createOperationRegistry } from '@fractalsynapse/treeseed/operations';
    const catalogs = {
      'sitemap.yaml': { routes: {} },
      'openapi.yaml': { components: {}, paths: { '/greeting': { get: {
        operationId: 'greet', responses: { 200: { content: { 'application/json': { schema: { type: 'string' } } } } }
      } } } },
      'mcp.yaml': { bindings: { browserOnly: [] }, tools: {}, resources: {} }
    };
    export default definePlugin({ async mount(context) {
      const { handler } = await import('./dist/server/entry.mjs');
      const operations = createOperationRegistry(loadContracts(name => catalogs[name]), { problem: (_status, _code, message) => new Error(message) });
      context.effect(() => operations.register('greet', () => context.get('greeting')));
      context.provide('treeseedApplication', { host: '127.0.0.1', port: 0, async handle(req, res) {
        if (req.url !== '/greeting') return handler(req, res);
        const { result } = await operations.invoke('greet', { path: {}, query: {}, header: {} }, null, 'api');
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(result));
      } });
    } });
  `);
  await write('astro.config.ts', `
    import node from '@astrojs/node';
    import { profileIntegration } from '@fractalsynapse/treeseed/astro';
    export default { output: 'server', adapter: node({mode: 'middleware'}), integrations: [profileIntegration('treeseed.json')] };
  `);
  await write('treeseed.json', {
    name: 'derivative', base: ['./default.json', './base-page.json', './application.json'].map(manifest => ({ manifest })),
    plugins: [{ manifest: './replacement.json' }], required: ['treeseedApplication'],
    replace: { 'service:greeting': 'replacement', 'route:home': 'replacement' },
  });
  const bin = (name: string) => join(project, 'node_modules', '.bin', name);
  execFileSync(bin('trsd'), ['plugin', 'build'], { cwd: project });
  execFileSync(bin('treeseed'), ['plugin', 'check'], { cwd: project });
  execFileSync(bin('astro'), ['build'], { cwd: project });
  const lock = await readFile(join(project, 'treeseed.lock.json'), 'utf8');
  await write('draft.json', { id: 'draft', sdk: 1, entry: './draft.ts' });
  await write('draft.ts', 'throw new Error("The unpromoted plugin was imported");');
  execFileSync(bin('trsd'), ['plugin', 'add', './draft.json'], { cwd: project });
  assert.throws(() => execFileSync(bin('trsd'), ['plugin', 'check'], { cwd: project, stdio: 'pipe' }), /lock differs/);
  assert.equal(await readFile(join(project, 'treeseed.lock.json'), 'utf8'), lock);

  async function serve(profile: string) {
    const server = spawn(bin('trsd'), ['--profile', profile, 'serve'], {
      cwd: project, env: { ...process.env, HOST: '127.0.0.1', PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
    });
    t.after(async () => {
      if (server.exitCode === null && server.signalCode === null) {
        server.kill();
        await once(server, 'exit');
      }
    });
    const port = await Promise.race([
      once(server.stdout, 'data').then(([chunk]) => /ready on (\d+)/.exec(String(chunk))?.[1]),
      once(server, 'exit').then(([code]) => { throw new Error(`Derivative exited before readiness (${code}).`); }),
    ]);
    assert.ok(port);
    return 'http://127.0.0.1:' + port;
  }
  const origin = await serve('treeseed.json');
  const reader = await (await fetch(origin)).text();
  assert.match(reader, /<h1[^>]*>Derived reader<\/h1>/);
  assert.match(reader, /<a href="\/greeting">Read the greeting<\/a>/);
  assert.equal(await (await fetch(origin + '/greeting')).json(), 'Derived service');

  execFileSync(bin('trsd'), ['plugin', 'build'], { cwd: project });
  assert.throws(() => execFileSync(bin('trsd'), ['serve'], { cwd: project, stdio: 'pipe' }), /web build does not match/);

  const profile = 'publishing.json';
  const run = (...args: string[]) => execFileSync(bin('trsd'), ['--profile', profile, ...args], { cwd: project, encoding: 'utf8' });
  run('init', '--bundle', 'publishing');
  assert.deepEqual(JSON.parse(run('plugin', 'list')), ['publishing-database', 'publishing-records', 'publishing-identity', 'publishing-web']);
  const publishing = JSON.parse(await readFile(join(project, profile), 'utf8'));
  await write('publishing-fixture.json', { id: 'publishing-fixture', sdk: 1, entry: './publishing-fixture.ts',
    provides: ['publishingDatabase', 'publishingRecords', 'publishingIdentity'],
  });
  await write('publishing-fixture.ts', `
    import { definePlugin } from '@fractalsynapse/treeseed/sdk';
    export default definePlugin({ mount(context) {
      context.provide('publishingDatabase', { query: async () => {} });
      context.provide('publishingIdentity', {});
      context.provide('publishingRecords', { publicLibrary: async () => [{ slug: 'field-notes', title: 'Field notes' }] });
    } });
  `);
  publishing.plugins = [{ manifest: './publishing-fixture.json' }];
  publishing.replace = Object.fromEntries(['Database', 'Records', 'Identity'].map(service =>
    ['service:publishing' + service, 'publishing-fixture']));
  await write(profile, publishing);
  run('plugin', 'build');
  const publishingOrigin = await serve(profile);
  assert.match(await (await fetch(publishingOrigin)).text(), /href="\/read\/field-notes">Field notes/);
  assert.deepEqual(await (await fetch(publishingOrigin + '/api/v1/collections')).json(), [{ slug: 'field-notes', title: 'Field notes' }]);
  assert.match(await (await fetch(publishingOrigin + '/theme.css')).text(), /--surface/);
});
