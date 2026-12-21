import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { dirname, join, resolve } from 'node:path';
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
  const requireFromConsumer = createRequire(join(project, 'package.json'));
  const installedPackage = requireFromConsumer('@fractalsynapse/treeseed/package.json') as {
    version: string;
    bin: Record<string, string>;
    exports: Record<string, string>;
  };
  for (const entry of Object.keys(installedPackage.exports)) {
    requireFromConsumer.resolve('@fractalsynapse/treeseed' + (entry === '.' ? '' : entry.slice(1)));
  }
  if (pack) {
    assert.equal(installedPackage.bin.trsd, './dist/apps/cli/src/main.js');
    assert.equal(installedPackage.bin.treeseed, installedPackage.bin.trsd);
    for (const [entry, path] of Object.entries({
      astro: 'apps/web/src/astro.js',
      transport: 'apps/api/src/gateway.js',
      mcp: 'apps/mcp/src/gateway.js',
      runtime: 'packages/runtime/src/runtime.js',
      'runtime/application': 'packages/runtime/src/application.js',
      'api/gateway-plugin': 'apps/api/src/gateway-plugin.js',
      'mcp/gateway-plugin': 'apps/mcp/src/gateway-plugin.js',
      'web/gateway-plugin': 'apps/web/src/gateway-plugin.js',
      'profiles/publication': 'profiles/publication/cordis.yml',
      documents: 'packages/knowledge/src/documents.js',
      'publishing/release-service': 'packages/publication/src/release-service.js',
    })) {
      assert.ok(requireFromConsumer.resolve('@fractalsynapse/treeseed/' + entry).endsWith('/dist/' + path), entry);
    }
    const installedRoot = resolve(requireFromConsumer.resolve('@fractalsynapse/treeseed/package.json'), '..');
    const paths = execFileSync('tar', ['-tzf', resolve(pack)], { encoding: 'utf8' }).trim().split('\n');
    const retired = /(?:packages\/(?:platform|contracts)\/|treeseed-plugin-.*\.json|\[\.\.\.publishing\]|001_publishing\.sql)/i;
    assert.deepEqual(paths.filter(path => retired.test(path)), []);
    assert.ok(paths.includes('package/LICENSE'));
    assert.ok(paths.includes('package/dist/config/postgres/migrations/001_publishing_core.sql'));

    for (const catalog of ['apps/api/specs/openapi.yaml', 'apps/mcp/specs/mcp.yaml', 'apps/web/specs/sitemap.yaml']) {
      assert.deepEqual(await readFile(join(installedRoot, 'dist', catalog)), await readFile(new URL('../../' + catalog, import.meta.url)));
    }
  }
  if (version) {
    assert.ok(integrity, 'Registry installs require the reviewed archive integrity.');
    const lock = JSON.parse(await readFile(join(project, 'package-lock.json'), 'utf8'));
    const installed = lock.packages['node_modules/@fractalsynapse/treeseed'];
    assert.equal(installed.version, version);
    assert.equal(installed.integrity, integrity);
  }

  await mkdir(join(project, 'feature'));
  await write('default.ts', `
    export default { provide: ['greeting'], apply() { throw new Error('The replaced provider mounted'); } };
  `);
  await write('base-page.ts', `
    import { definePlugin } from '@fractalsynapse/treeseed/sdk';
    export default definePlugin({ apply() {}, routes: [{ id: 'home', pattern: '/', entrypoint: './default.astro' }] });
  `);
  await write('default.astro', '<h1>Base reader</h1>');
  await write('sitemap.yaml', { routes: {
    home: { path: '/', label: 'Home', operations: ['greet'] },
    administration: { path: '/work/admin', label: 'Administration' },
  } });
  await write('openapi.yaml', {
    openapi: '3.1.1', info: { title: 'Derivative', version: '1' },
    paths: { '/api/greeting': { get: {
      operationId: 'greet', 'x-phase': 'fixture',
      'x-policy': { actor: 'public', scope: 'fixture', capability: 'greeting:read', effect: 'read' },
      responses: { 200: { description: 'Greeting', content: { 'application/json': { schema: { type: 'string' } } } } },
    } } },
  });
  await write('mcp.yaml', {
    transport: { product: { endpoint: '/mcp', protocol: '2026-07-28' } },
    bindings: { browserOnly: [] }, tools: {}, resources: {},
  });
  await write('feature/message.ts', 'export const greeting = "Derived service";\n');
  await write('replacement.ts', `
    import { defineCommands, defineOperations, definePlugin } from '@fractalsynapse/treeseed/sdk';
    import { greeting } from './feature/message.ts';
    export default definePlugin({
      provides: ['greeting'],
      commandRequires: { greet: ['greeting'], 'greet formal': ['greeting'] },
      inputs: ['./feature'],
      routes: [{ id: 'home', pattern: '/', entrypoint: './feature/derived.astro', components: ['publicLayout'] }],
      catalogs: { sitemap: './sitemap.yaml', openapi: './openapi.yaml', mcp: './mcp.yaml' },
      apply(context) { context.provide('greeting', greeting); },
      requestContext() {
        return async request => request.headers.has('x-use-bundled-page-context') ? {} : ({ sharedPages: {
          workspaceEntry: async () => ({ account: { displayName: 'Workspace editor', capabilities: ['greeting:read'] } }),
          administration: {
            links: [{ href: '/api/greeting', label: 'Greeting', title: 'Greeting', capability: 'greeting:read' }],
            summary: 'Administer the derivative workspace.',
            priority: async () => undefined,
          },
        } });
      },
      operations: defineOperations()(ctx => ctx, { greet: ctx => () => ctx.get('greeting') }),
      commands: defineCommands(ctx => ctx, {
        greet: ctx => args => console.log(ctx.get('greeting'), ...args),
        'greet formal': () => args => console.log('Welcome', ...args),
      }),
      transport() {
        const origin = new URL('http://127.0.0.1:4322');
        return { origin, host: '127.0.0.1', port: 0,
          operations: { problem: (_status, _code, message) => new Error(message) },
          http: { mount: '/api', problem: () => undefined, notFound: {} },
          mcp: { name: 'fixture', version: '1', path: '/mcp', origin } };
      },
    });
  `);
  await write('feature/derived.astro', `---
import EditionHeading from '@fractalsynapse/treeseed/ui/EditionHeading.astro';
import PublicLayout from 'virtual:treeseed/web-components/publicLayout';
---
<PublicLayout title="Derived reader">
  <EditionHeading typeLabel="Collection" title="Derived reader" summary="An exact release">
    <a href="/api/greeting">Read the greeting</a>
  </EditionHeading>
</PublicLayout>`);
  await write('fixture-api.ts', `
    import { definePlugin } from '@fractalsynapse/treeseed/sdk';
    import { createHttpGateway } from '@fractalsynapse/treeseed/transport';
    export default definePlugin({
      provides: ['treeseedApiGateway'],
      apply(ctx) {
        ctx.provide('treeseedApiGateway', (operations, policy) => {
          const gateway = createHttpGateway(operations, policy);
          return async request => {
            const response = await gateway.fetch(request);
            response.headers.set('x-fixture-gateway', 'api');
            return response;
          };
        });
      },
    });
  `);
  const gateways = ['api-gateway', 'mcp-gateway', 'web-gateway', 'application-runtime'];
  const bundle = '@fractalsynapse/treeseed/profiles/publication';
  const entry = (id: string, file = id + '.ts') => ({ id, name: '../../' + file });
  const profile = {
    bundles: [bundle],
    patches: [{ insert: [
      entry('default-provider', 'default.ts'), entry('base-page'), entry('fixture-api'), entry('replacement'),
    ] }],
    replace: { 'catalog:product': 'replacement', 'transport:application': 'replacement', 'service:greeting': 'replacement',
      'route:home': 'replacement', 'service:treeseedApiGateway': 'fixture-api' },
  };
  const writeProfile = async (name: string, value: object) => {
    const file = join('profiles', name, 'cordis.yml');
    await mkdir(join(project, dirname(file)), { recursive: true });
    await write(file, value); // JSON syntax is a subset of YAML 1.2.
  };
  // The derivative exercises the packaged runtime without database credentials.
  const runnable = { ...profile, patches: [...profile.patches, ...[
    'publishing-database', 'publishing-policy', 'publishing-releases', 'publishing-document-versions', 'publishing-data-access',
    'working-groups', 'publishing-books', 'publishing-collections', 'browser-session-storage', 'publishing-identity',
    'publishing-presentation', 'publishing-browser', 'publishing-export-storage', 'identity-accounts', 'publishing-transfers', 'publishing-accounts', 'publishing-branding', 'publishing-search', 'publishing-notices', 'workspace-schema', 'identity-schema', 'xml-schema', 'oidc-handoffs',
  ].map(id => ({ id, disabled: true }))] };
  await writeProfile('derivative', runnable);
  const lockPath = 'profiles/derivative/cordis.lock.yml';
  const bin = (name: string) => join(project, 'node_modules', '.bin', name);
  const runProfile = (profile: string, ...args: string[]) =>
    execFileSync(bin('trsd'), ['--profile', profile, ...args], { cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const run = (...args: string[]) => runProfile('derivative', ...args);
  await writeProfile('missing-mcp', { ...runnable, patches: [...runnable.patches, { id: 'mcp-gateway', disabled: true }] });
  assert.throws(() => runProfile('missing-mcp', 'plugin', 'build'), /Missing required TreeSeed service: treeseedMcpGateway/);
  run('plugin', 'build');
  execFileSync(bin('treeseed'), ['--profile', 'derivative', 'plugin', 'check'], { cwd: project });
  const selectedGateways = JSON.parse(run('plugin', 'list'));
  for (const id of ['fixture-api', 'mcp-gateway', 'web-gateway', 'application-runtime']) assert.ok(selectedGateways.includes(id), id);
  assert.ok(!selectedGateways.includes('api-gateway'));
  assert.equal(run('greet', 'reader').trim(), 'Derived service reader');
  assert.equal(run('greet', 'formal', '--reader').trim(), 'Welcome --reader');
  assert.match(run('--help'), /trsd greet formal/);
  runProfile('standalone', 'init');
  const inherited = JSON.parse(runProfile('standalone', 'plugin', 'inspect'));
  for (const id of [...gateways, 'default-catalog', 'publishing-reader-web', 'published-collection-operations', 'working-groups', 'publishing-books', 'publishing-collections', 'publishing-transfers']) {
    assert.ok(inherited.plugins.includes(id), id);
  }
  const names = execFileSync(bin('trsd'), ['profile', 'list'], { cwd: project, encoding: 'utf8' });
  assert.deepEqual(names.trim().split('\n'), ['derivative', 'missing-mcp', 'standalone']);
  await write('search-catalog.ts', `
    import { definePlugin } from '@fractalsynapse/treeseed/sdk';
    export default definePlugin({ catalogFragments: { openapi: './search.yaml', mcp: './search-mcp.yaml', sitemap: './search-sitemap.yaml' } });
  `);
  await write('search.yaml', { paths: { '/seam-audit/search': { get: {
    operationId: 'search', 'x-phase': 'publishing',
    'x-policy': { actor: 'human', scope: 'workspace', capability: 'knowledge:read', effect: 'read' },
    responses: { 200: { description: 'Search results', content: { 'application/json': { schema: { type: 'object' } } } } },
  } } } });
  await write('search-sitemap.yaml', { routes: { administration: { path: '/work/administration', label: 'Administration', operations: [] } } });
  await write('search-mcp.yaml', { bindings: { browserOnly: ['search'] } });
  await writeProfile('shared-search', { bundles: [bundle], patches: [{ insert: [entry('search-catalog')] }] });
  runProfile('shared-search', 'plugin', 'build');
  runProfile('shared-search', 'build');
  const searchPlan = JSON.parse(runProfile('shared-search', 'plugin', 'check'));
  assert.ok(searchPlan.plugins.includes('default-workspace-search'));
  assert.equal(searchPlan.routes.filter(({ id }: { id: string }) => id === 'search').length, 1);
  assert.ok(searchPlan.operations.some(({ id, owner }: { id: string; owner: string }) => id === 'search' && owner === 'workspace-search-operations'));
  await write('echo.ts', `
    import { defineCommands, definePlugin } from '@fractalsynapse/treeseed/sdk';
    export default definePlugin({
      configSchema: { type: 'object', required: ['message'], properties: { message: { type: 'string' } } },
      commands: defineCommands((_ctx, config) => config, { echo: config => () => console.log(config.message) }),
    });
  `);
  const echo = (...args: string[]) => runProfile('profile-edits', ...args);
  echo('init');
  echo('plugin', 'add', 'echo', '../../echo.ts', '--config', 'message: first');
  echo('plugin', 'build');
  assert.equal(echo('echo').trim(), 'first');
  echo('plugin', 'update', 'echo', '--config', 'message: second');
  assert.throws(() => echo('echo'), /lock differs/);
  echo('plugin', 'build');
  assert.equal(echo('echo').trim(), 'second');
  echo('plugin', 'remove', 'echo');
  echo('plugin', 'build');
  assert.throws(() => echo('echo'), /Unknown TreeSeed command/);
  for (const { name, service, keeps } of [
    { name: 'working-groups', service: 'publishingWorkingGroups', keeps: 'publishing-collections' },
    { name: 'publishing-collections', service: 'publishingCollections', keeps: 'working-groups' },
  ]) {
    const id = name + '-fixture';
    await write(id + '.ts', `
      import { defineCommands, definePlugin } from '@fractalsynapse/treeseed/sdk';
      export default definePlugin({
        provides: ['${service}'], apply(ctx) { ctx.provide('${service}', '${id}'); },
        commands: defineCommands(ctx => ctx, { 'plugin prove': ctx => () => console.log(ctx.get('${service}')) }),
        commandRequires: { 'plugin prove': ['${service}'] },
      });
    `);
    await writeProfile(id, { bundles: [bundle], patches: [{ insert: [entry(id)] }], replace: { ['service:' + service]: id } });
    const plugins = JSON.parse(runProfile(id, 'plugin', 'list'));
    assert.ok(plugins.includes(keeps));
    assert.ok(!plugins.includes(name));
    runProfile(id, 'plugin', 'build');
    assert.equal(runProfile(id, 'plugin', 'prove').trim(), id);
  }
  await writeProfile('product-override', profile);
  const extension = JSON.parse(runProfile('product-override', 'plugin', 'inspect'));
  assert.deepEqual(extension.routes, [{ id: 'administration', pattern: '/work/admin' }, { id: 'home', pattern: '/' }]);
  assert.ok(extension.plugins.includes('publishing-collections'));
  assert.ok(!extension.routes.some(({ id }: { id: string }) => id === 'library'));

  await write('sitemap-fragment.yaml', { routes: { greeting: { path: '/greeting', label: 'Greeting', operations: ['greet'] } } });
  const apiFragment = JSON.parse(await readFile(join(project, 'openapi.yaml'), 'utf8'));
  await write('api-fragment.yaml', { paths: apiFragment.paths });
  const operation = apiFragment.paths['/api/greeting'].get;
  await write('mcp-fragment.yaml', {
    tools: { greeting: { operationId: 'greet', phase: 'fixture', policy: operation['x-policy'], uiRoute: 'greeting' } },
  });
  await write('additive.ts', `
    import { definePlugin, defineOperations } from '@fractalsynapse/treeseed/sdk';
    export default definePlugin({
      catalogFragments: { sitemap: './sitemap-fragment.yaml', openapi: './api-fragment.yaml', mcp: './mcp-fragment.yaml' },
      routes: [{ id: 'greeting', entrypoint: './default.astro' }],
      operations: defineOperations()(() => null, { greet: () => () => 'Hello' }),
    });
  `);
  await writeProfile('additive', { bundles: [bundle], patches: [{ insert: [entry('additive')] }] });
  runProfile('additive', 'plugin', 'build');
  const additive = JSON.parse(runProfile('additive', 'plugin', 'inspect'));
  assert.ok(additive.routes.some(({ id }: { id: string }) => id === 'library'));
  assert.ok(additive.routes.some(({ id, pattern }: { id: string; pattern: string }) => id === 'greeting' && pattern === '/greeting'));
  assert.ok(additive.operations.some(({ id }: { id: string }) => id === 'listPublishedCollections'));
  assert.ok(additive.operations.some(({ id }: { id: string }) => id === 'greet'));

  await write('replace-pages.ts', `
    import { definePlugin } from '@fractalsynapse/treeseed/sdk';
    export default definePlugin({ routes: [
      { id: 'library', entrypoint: './default.astro' },
      { id: 'workspace', entrypoint: './default.astro' },
    ] });
  `);
  await writeProfile('replace-pages', {
    bundles: [bundle], patches: [{ insert: [entry('replace-pages')] }],
    replace: { 'route:library': 'replace-pages', 'route:workspace': 'replace-pages' },
  });
  runProfile('replace-pages', 'plugin', 'build');
  await write('assert-page-overrides.ts', `
    import assert from 'node:assert/strict';
    import { resolveLockedProfile } from '@fractalsynapse/treeseed/profile';
    const plan = await resolveLockedProfile('profiles/replace-pages/cordis.yml');
    assert.equal(plan.routes.filter(route => route.entrypoint.endsWith('/default.astro')).length, 2);
    for (const path of ['/theme.css', '/auth/sign-in', '/auth/callback', '/read/{slug}/{release}/download.xml']) {
      assert.ok(plan.native.some(({ route }) => route.path === path), path);
    }
    assert.ok(plan.operations.some(({ id }) => id === 'listPublishedCollections'));
  `);
  execFileSync(process.execPath, ['assert-page-overrides.ts'], { cwd: project });

  run('build');

  const server = spawn(bin('trsd'), ['--profile', 'derivative', 'serve'], { cwd: project, stdio: ['ignore', 'pipe', 'inherit'] });
  const stopped = once(server, 'exit');
  t.after(async () => {
    server.kill();
    await stopped;
  });
  const port = await Promise.race([
    once(server.stdout, 'data').then(([chunk]) => /ready on (\d+)/.exec(String(chunk))?.[1]),
    stopped.then(([code]) => { throw new Error(`Derivative exited before readiness (${code}).`); }),
  ]);
  assert.ok(port);
  const origin = 'http://127.0.0.1:' + port;
  const reader = await (await fetch(origin)).text();
  assert.match(reader, /<h1[^>]*>Derived reader<\/h1>/);
  assert.match(reader, /<title>Derived reader · TreeSeed<\/title>/);
  const administration = await fetch(origin + '/work/admin');
  assert.equal(administration.status, 200);
  const adminPage = await administration.text();
  assert.match(adminPage, /<title>Administration · TreeSeed<\/title>/);
  assert.match(adminPage, /aria-label="Account for Workspace editor"/);
  assert.match(adminPage, /Administer the derivative workspace/);
  const defaultAdmin = await fetch(origin + '/work/admin', { headers: { 'x-use-bundled-page-context': '1' }, redirect: 'manual' });
  assert.equal(defaultAdmin.status, 302);
  assert.equal(defaultAdmin.headers.get('location'), '/auth/sign-in?continue=%2Fwork%2Fadmin');
  const greeting = await fetch(origin + '/api/greeting');
  assert.equal(greeting.headers.get('x-fixture-gateway'), 'api');
  assert.equal(await greeting.json(), 'Derived service');

  const lock = await readFile(join(project, lockPath), 'utf8');
  await write('feature/message.ts', 'export const greeting = "Edited service";\n');
  assert.throws(() => run('plugin', 'check'), /lock differs/);
  run('plugin', 'build');
  assert.throws(() => run('serve'), /web build does not match/);
  await write('feature/message.ts', 'export const greeting = "Derived service";\n');
  run('plugin', 'build');
  assert.equal(await readFile(join(project, lockPath), 'utf8'), lock);

  await write('outside.ts', 'export const unauthorized = "outside";\n');
  const pagePath = join(project, 'feature/derived.astro');
  const originalPage = await readFile(pagePath, 'utf8');
  await write('feature/derived.astro', originalPage.replace('---\n',
    '---\nimport { unauthorized } from "../outside.ts";\n') + '\n{unauthorized}');
  run('plugin', 'build');
  assert.throws(() => run('build'), /Undeclared TreeSeed production input/);
  await write('feature/derived.astro', originalPage);

  const entryPath = join(project, 'replacement.ts');
  const originalEntry = await readFile(entryPath, 'utf8');
  await write('replacement.ts', 'import "./outside.ts";\n' + originalEntry);
  assert.throws(() => run('plugin', 'build'), /Undeclared TreeSeed production input/);
  await write('replacement.ts', originalEntry);
  run('plugin', 'build');
  assert.equal(await readFile(join(project, lockPath), 'utf8'), lock);

  await write('obsolete.ts', 'export default { sdk: 2, apply() {} };');
  assert.throws(() => run('plugin', 'add', 'obsolete', '../../obsolete.ts'), /requires SDK 2/);
  assert.equal(await readFile(join(project, lockPath), 'utf8'), lock);

  // Block definition resolution after the CLI has acquired the writer lock.
  execFileSync('mkfifo', [join(project, 'interrupted.ts')]);
  await writeProfile('derivative', { ...runnable, patches: [...runnable.patches, { insert: [entry('interrupted')] }] });
  const probe = new DatabaseSync(join(project, lockPath + '.writer.sqlite'));
  const interrupted = spawn(bin('trsd'), ['--profile', 'derivative', 'plugin', 'build'], { cwd: project, stdio: 'ignore' });
  const interruptedExit = once(interrupted, 'exit');
  try {
    let locked = false;
    for (let attempt = 0; attempt < 100 && !locked; attempt++) {
      try { probe.exec('BEGIN IMMEDIATE; ROLLBACK;'); }
      catch (error) {
        assert.match(String(error), /database is locked/);
        locked = true;
      }
      if (!locked) await delay(25);
    }
    assert.ok(locked);
  } finally {
    interrupted.kill('SIGKILL');
    await interruptedExit;
    probe.close();
  }
  await writeProfile('derivative', runnable);
  assert.equal(await readFile(join(project, lockPath), 'utf8'), lock);
  run('plugin', 'check');
});
