import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { stringify } from 'yaml';
import { checkProfileLock, lockPath, profileFile, profileLock, resolveLockedProfile, resolveProfile, type Profile } from '../src/profile.ts';
import { mountProfile } from '../src/runtime.ts';
import type { PluginManifest } from '../../sdk/src/sdk.ts';

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'treeseed-profile-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = profileFile(directory, 'fixture');
  await mkdir(dirname(filename), { recursive: true });
  await writeFile(filename, '{}');
  async function plugin(
    metadata: Pick<PluginManifest, 'id' | 'requires' | 'provides' | 'routes' | 'webComponents' | 'configSchema' | 'migrations' | 'appendedMigrations' | 'catalogScoped' | 'defaultProvider' | 'defaultComponentProvider'> & { sdk?: number },
    apply: string, imports = '',
  ) {
    const { id, requires: inject, sdk = 3, ...contributions } = metadata;
    await writeFile(join(directory, id + '.mjs'),
      `${imports}\nexport default { ...${JSON.stringify({ sdk, inject, ...contributions })}, ${apply} };`);
    return { id, name: '../../' + id + '.mjs' };
  }
  return { directory, filename, plugin };
}

test('explicit replacements select the provider and page without mounting the superseded component', async t => {
  const { directory, filename, plugin } = await fixture(t);
  await writeFile(join(directory, 'old.astro'), 'old');
  await writeFile(join(directory, 'new.astro'), 'new');
  const original = await plugin({ id: 'original', provides: ['sample'], routes: [{ id: 'home', pattern: '/', entrypoint: './old.astro' }] },
    'apply() { throw new Error("superseded provider must not mount") }');
  const replacement = await plugin({ id: 'replacement', provides: ['sample'], routes: [{ id: 'home', pattern: '/', entrypoint: './new.astro' }] },
    'apply(ctx) { ctx.provide("sample", 42) }');
  const consumer = await plugin({ id: 'consumer', requires: ['sample'], provides: ['result'] },
    'apply(ctx) { ctx.provide("result", ctx.get("sample") + 1) }');
  const profile: Profile = { patches: [{ insert: [consumer, original, replacement] }], required: ['result'] };
  await assert.rejects(resolveProfile(filename, profile), /Select one provider for service:sample/);
  await assert.rejects(resolveProfile(filename, { ...profile, replace: { 'service:sample': 'replacement' } }), /Select one provider for route:home/);
  const providerOnly = await plugin({ id: 'new-service', provides: ['sample'] }, 'apply() {}');
  const kept = await resolveProfile(filename, {
    ...profile, patches: [{ insert: [consumer, original, providerOnly] }], replace: { 'service:sample': 'new-service' },
  });
  assert.equal(kept.routes[0]?.entrypoint, join(directory, 'old.astro'));
  const selected = { ...profile, replace: { 'service:sample': 'replacement', 'route:home': 'replacement' } };
  const plan = await resolveProfile(filename, selected);
  assert.deepEqual(plan.plugins.map(({ manifest }) => manifest.id), ['replacement', 'consumer']);
  assert.equal(plan.routes[0]?.entrypoint, join(directory, 'new.astro'));
  await writeFile(filename, stringify(selected));
  await writeFile(lockPath(filename), stringify(profileLock(plan)));
  checkProfileLock(filename, plan);
  assert.equal((await resolveLockedProfile(filename)).digest, plan.digest);
  await writeFile(filename, stringify({ ...selected, required: ['sample'] }));
  await assert.rejects(resolveLockedProfile(filename), /lock differs/);
  const root = await mountProfile(plan);
  assert.equal(root.get('result'), 43);
  await root.fiber.dispose();
});

test('a default service mounts only when the profile supplies no standard provider', async t => {
  const { filename, plugin } = await fixture(t);
  const fallback = await plugin({ id: 'default-reader', provides: ['reader'], defaultProvider: true, catalogScoped: true },
    'apply(ctx) { ctx.provide("reader", "stock") }');
  const custom = await plugin({ id: 'custom-reader', provides: ['reader'] },
    'apply(ctx) { ctx.provide("reader", "custom") }');
  const duplicate = await plugin({ id: 'other-reader', provides: ['reader'] }, 'apply() {}');
  const consumer = await plugin({ id: 'consumer', requires: ['reader'] },
    'apply(ctx) { if (!ctx.get("reader")) throw new Error("Missing reader"); }');

  const stock = await resolveProfile(filename, { patches: [{ insert: [consumer, fallback] }] });
  const stockContext = await mountProfile(stock);
  assert.equal(stockContext.get('reader'), 'stock');
  await stockContext.fiber.dispose();

  const extension = await resolveProfile(filename, { patches: [{ insert: [consumer, fallback, custom] }] });
  assert.deepEqual(extension.plugins.map(({ manifest }) => manifest.id), ['custom-reader', 'consumer']);
  const extensionContext = await mountProfile(extension);
  assert.equal(extensionContext.get('reader'), 'custom');
  await extensionContext.fiber.dispose();

  await assert.rejects(resolveProfile(filename, { patches: [{ insert: [consumer, fallback, custom, duplicate] }] }),
    /Select one provider for service:reader/);
});

test('ordered bundles can configure native Cordis modules and disable entries by ID', async t => {
  const { directory, filename } = await fixture(t);
  const installed = join(directory, 'node_modules', 'fixture-counter');
  await mkdir(installed, { recursive: true });
  await writeFile(join(installed, 'package.json'), JSON.stringify({
    name: 'fixture-counter', version: '1.0.0', type: 'module', exports: { import: './counter.mjs' },
  }));
  await writeFile(join(installed, 'counter.mjs'),
    'export default { inject: ["std:fs"], provide: ["count"], apply(ctx, config) { ctx.provide("count", config.count) } };');
  await writeFile(join(directory, 'broken.mjs'), 'throw new Error("disabled component imported");');
  const bundle = (count: number) => ({ patches: [{ id: 'counter', config: { count } }] });
  await writeFile(join(directory, 'base.yml'), stringify({ patches: [{ insert: [
    { id: 'counter', name: 'fixture-counter', config: { count: 1 } },
    { id: 'broken', name: './broken.mjs' },
  ] }] }));
  await writeFile(join(directory, 'settings.yml'), stringify({ bundles: ['./base.yml'], ...bundle(2) }));
  await writeFile(filename, stringify({ bundles: ['../../base.yml', '../../settings.yml'],
    patches: [...bundle(3).patches, { id: 'broken', disabled: true }],
  }));
  const plan = await resolveProfile(filename);
  assert.deepEqual(plan.plugins.map(({ manifest }) => manifest.id), ['counter']);
  const ctx = await mountProfile(plan);
  assert.equal(ctx.get('count'), 3);
  await ctx.fiber.dispose();
});

test('a derivative inherits a layout and can override it for an installed Astro page', async t => {
  const { directory, filename, plugin } = await fixture(t);
  const installed = join(directory, 'node_modules', 'fixture-pages');
  await mkdir(installed, { recursive: true });
  await writeFile(join(installed, 'package.json'), JSON.stringify({
    name: 'fixture-pages', version: '1.0.0', type: 'module', exports: { './home.astro': './home.astro' },
  }));
  await writeFile(join(installed, 'home.astro'), '<h1>Home</h1>');
  const layoutPath = join(directory, 'layout.astro');
  await writeFile(layoutPath, '<main><slot /></main>');
  const route = await plugin({ id: 'route', routes: [{
    id: 'home', pattern: '/', entrypoint: 'fixture-pages/home.astro', components: ['frame'],
  }] }, 'apply() {}');
  const layout = await plugin({ id: 'layout', webComponents: { frame: './layout.astro' } }, 'apply() {}');
  const defaultLayoutPath = join(directory, 'default-layout.astro');
  await writeFile(defaultLayoutPath, '<article><slot /></article>');
  const fallback = await plugin({ id: 'fallback', defaultComponentProvider: true,
    webComponents: { frame: './default-layout.astro' } }, 'apply() {}');
  const other = await plugin({ id: 'other', webComponents: { frame: './layout.astro' } }, 'apply() {}');
  await assert.rejects(resolveProfile(filename, { patches: [{ insert: [route] }] }), /requires Web component frame/);
  const inherited = await resolveProfile(filename, { patches: [{ insert: [route, fallback] }] });
  assert.equal(inherited.webComponents.get('frame'), defaultLayoutPath);
  await assert.rejects(resolveProfile(filename, { patches: [{ insert: [route, fallback, layout, other] }] }), /Select one provider for component:frame/);
  const replacement = await resolveProfile(filename, {
    patches: [{ insert: [route, layout, other] }], replace: { 'component:frame': 'other' },
  });
  assert.equal(replacement.webComponents.get('frame'), layoutPath);
  const profile = { patches: [{ insert: [route, layout, fallback] }] };
  const plan = await resolveProfile(filename, profile);
  assert.equal(plan.routes[0]?.entrypoint, join(installed, 'home.astro'));
  assert.equal(plan.webComponents.get('frame'), layoutPath);
  await writeFile(layoutPath, '<article><slot /></article>');
  assert.notEqual((await resolveProfile(filename, profile)).digest, plan.digest);
});

test('invalid selections fail before Cordis activation', async t => {
  const { filename, plugin } = await fixture(t);
  const neverMount = 'apply() { throw new Error("unexpected mount") }';
  const a = await plugin({ id: 'a', requires: ['b'], provides: ['a'] }, neverMount);
  const b = await plugin({ id: 'b', requires: ['a'], provides: ['b'] }, neverMount);
  const obsolete = await plugin({ id: 'unsupported', sdk: 2 }, neverMount);
  const configured = await plugin({ id: 'configured', configSchema: { type: 'boolean' } }, neverMount);
  await assert.rejects(resolveProfile(filename, { patches: [{ insert: [a] }] }), /Missing required TreeSeed service: b/);
  await assert.rejects(resolveProfile(filename, { patches: [{ insert: [a, b] }] }), /Cyclic plugin dependencies/);
  await assert.rejects(resolveProfile(filename, { patches: [{ insert: [obsolete] }] }), /requires SDK 2/);
  await assert.rejects(resolveProfile(filename, { patches: [{ insert: [{ ...configured, config: 'yes' }] }] }), /Invalid config/);
  await assert.rejects(resolveProfile(filename, { patches: [{ insert: [a, a] }] }), /Duplicate plugin ID/);
  await assert.rejects(resolveProfile(filename, { patches: [{ id: 'missing', disabled: true }] }), /Unknown plugin patch target/);
  await writeFile(filename, 'patches: [{ insert: [{ id: bad, name: !!js dangerous }] }]');
  await assert.rejects(resolveProfile(filename), /Invalid YAML/);
});

test('startup failure disposes the already-mounted providers', async t => {
  const { directory, filename, plugin } = await fixture(t);
  const marker = join(directory, 'disposed');
  const provider = await plugin({ id: 'provider', provides: ['first'] }, `apply(ctx) {
    ctx.effect(() => () => writeFile(${JSON.stringify(marker)}, 'done'));
    ctx.provide('first', true);
  }`, "import { writeFile } from 'node:fs/promises';");
  const broken = await plugin({ id: 'broken', requires: ['first'] }, 'apply() { throw new Error("startup fixture") }');
  const plan = await resolveProfile(filename, { patches: [{ insert: [provider, broken] }] });
  await assert.rejects(mountProfile(plan), /broken failed: startup fixture/);
  assert.equal(await readFile(marker, 'utf8'), 'done');
});

test('the inherited gateway reads transport policy after the product plugins mount', async t => {
  const { filename, plugin } = await fixture(t);
  const transport = await plugin({ id: 'transport' }, 'apply() {}, transport(ctx) { return ctx.get("workspaceTransport") }');
  const product = await plugin({ id: 'product', provides: ['workspaceTransport'] },
    'apply(ctx) { ctx.provide("workspaceTransport", { port: 4321 }) }');
  const app = await plugin({ id: 'app', provides: ['treeseedApplication'] }, `apply(ctx) {
    ctx.provide('treeseedApplication', { configure({ transport }) {
      if (transport?.port !== 4321) throw new Error('The inherited transport missed the product contribution.');
    } });
  }`);
  const plan = await resolveProfile(filename, { patches: [{ insert: [transport, app, product] }] });
  assert.equal(plan.plugins[0]?.manifest.id, 'transport');
  const root = await mountProfile(plan);
  await root.fiber.dispose();
});


test('new providers cannot reorder the applied migration prefix', async t => {
  const { directory, filename, plugin } = await fixture(t);
  const migration = async (name: string) => { await writeFile(join(directory, name), 'SELECT 1;'); return './' + name; };
  const baseline = await migration('001_database.sql');
  const database = await plugin({ id: 'database', provides: ['db'], migrations: [baseline] }, 'apply() {}');
  const existing = await plugin({ id: 'existing', requires: ['service'], migrations: [await migration('002_existing.sql')] }, 'apply() {}');
  const service = await plugin({ id: 'service', requires: ['db'], provides: ['service'] }, 'apply() {}');
  const added = await plugin({ id: 'added', requires: ['db'], migrations: [await migration('003_added.sql')] }, 'apply() {}');
  const before = await resolveProfile(filename, { patches: [{ insert: [database, existing, service] }] });
  const after = await resolveProfile(filename, { patches: [{ insert: [database, existing, service, added] }] });
  assert.deepEqual(after.migrations.slice(0, before.migrations.length), before.migrations);
  assert.equal(after.migrations.at(-1)?.id, 'added/003_added.sql');
  const upgraded = await plugin({
    id: 'upgraded-database', provides: ['db'], migrations: [baseline],
    appendedMigrations: [await migration('005_preferences.sql'), await migration('004_addresses.sql')],
  }, 'apply() {}');
  const upgradedPlan = await resolveProfile(filename, { patches: [{ insert: [{ ...upgraded, id: database.id }, existing, service, added] }] });
  assert.deepEqual(upgradedPlan.migrations.slice(0, after.migrations.length), after.migrations);
  assert.deepEqual(upgradedPlan.migrations.slice(after.migrations.length).map(item => item.id),
    ['database/004_addresses.sql', 'database/005_preferences.sql']);
});

test('catalog-scoped routes activate their provider migrations only when selected', async t => {
  const { directory, filename, plugin } = await fixture(t);
  await writeFile(join(directory, 'home.astro'), 'home');
  await writeFile(join(directory, '001_account.sql'), 'SELECT 1;');
  const account = await plugin({
    id: 'account', provides: ['account'], catalogScoped: true, migrations: ['./001_account.sql'],
  }, 'apply(ctx) { ctx.provide("account", true) }');
  const page = await plugin({ id: 'page', requires: ['account'], catalogScoped: true,
    routes: [{ id: 'home', pattern: '/', entrypoint: './home.astro', forOperation: 'readAccount' }],
  }, 'apply() {}');
  const operation = await plugin({ id: 'read' }, 'apply() {}, operations: { ids: ["readAccount"] }');
  const inactive = await resolveProfile(filename, { patches: [{ insert: [account, page] }] });
  assert.deepEqual(inactive.routes, []);
  assert.deepEqual(inactive.migrations, []);
  assert.deepEqual(inactive.plugins, []);
  const active = await resolveProfile(filename, { patches: [{ insert: [account, page, operation] }] });
  assert.deepEqual(active.routes.map(route => route.id), ['home']);
  assert.deepEqual(active.plugins.map(({ manifest }) => manifest.id), ['account', 'read', 'page']);
  assert.deepEqual(active.migrations.map(migration => migration.id), ['account/001_account.sql']);
});
