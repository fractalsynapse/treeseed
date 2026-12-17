import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { checkProfileLock, lockPath, profileLock, resolveProfile, type Profile } from '../src/profile.ts';
import { mountProfile } from '../src/runtime.ts';
import type { PluginManifest } from '../../sdk/src/sdk.ts';

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'treeseed-profile-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  async function plugin(manifest: Omit<PluginManifest, 'entry' | 'sdk'> & { sdk?: number }, module: string) {
    await writeFile(join(directory, manifest.id + '.mjs'), module);
    await writeFile(join(directory, manifest.id + '.json'), JSON.stringify({ sdk: 2, entry: './' + manifest.id + '.mjs', ...manifest }));
    return { manifest: './' + manifest.id + '.json' };
  }
  return { directory, filename: join(directory, 'treeseed.json'), plugin };
}

test('an explicit replacement supplies dependent plugins and the chosen page', async t => {
  const { directory, filename, plugin } = await fixture(t);
  await writeFile(join(directory, 'old.astro'), 'old');
  await writeFile(join(directory, 'new.astro'), 'new');
  const original = await plugin({ id: 'original', provides: ['sample'], routes: [{ id: 'home', pattern: '/', entrypoint: './old.astro' }] },
    'throw new Error("superseded provider must not be imported")');
  const replacement = await plugin({ id: 'replacement', provides: ['sample'], routes: [{ id: 'home', pattern: '/', entrypoint: './new.astro' }] },
    'export default { mount(ctx) { ctx.provide("sample", 42) } }');
  const consumer = await plugin({ id: 'consumer', requires: ['sample'], provides: ['result'] },
    'export default { mount(ctx) { ctx.provide("result", ctx.get("sample") + 1) } }');
  const profile = { sdk: 2 as const, name: 'fixture', plugins: [consumer, original, replacement], required: ['result'] };
  assert.throws(() => resolveProfile(filename, profile), /Select one provider for service:sample/);
  assert.throws(() => resolveProfile(filename, { ...profile, replace: { 'service:sample': 'replacement' } }), /Select one provider for route:home/);
  const providerOnly = await plugin({ id: 'new-service', provides: ['sample'] }, 'export default { mount() {} };');
  const kept = resolveProfile(filename, { ...profile, plugins: [consumer, original, providerOnly], replace: { 'service:sample': 'new-service' } });
  assert.equal(kept.routes[0]?.entrypoint, join(directory, 'old.astro'));
  const selected = { ...profile, replace: { 'service:sample': 'replacement', 'route:home': 'replacement' } };
  const plan = resolveProfile(filename, selected);
  assert.deepEqual(plan.plugins.map(({ manifest }) => manifest.id), ['replacement', 'consumer']);
  assert.equal(plan.routes[0]?.entrypoint, join(directory, 'new.astro'));
  await writeFile(lockPath(filename), JSON.stringify(profileLock(plan)));
  checkProfileLock(filename, plan);
  assert.throws(() => checkProfileLock(filename, resolveProfile(filename, { ...selected, name: 'changed' })), /lock differs/);
  const root = await mountProfile(plan);
  assert.equal(root.get('result'), 43);
  await root.fiber.dispose();
});

test('missing services, incompatible manifests and cycles fail before imports', async t => {
  const { filename, plugin } = await fixture(t);
  const a = await plugin({ id: 'a', requires: ['b'], provides: ['a'] }, 'throw new Error("unexpected import")');
  const b = await plugin({ id: 'b', requires: ['a'], provides: ['b'] }, 'throw new Error("unexpected import")');
  const incompatible = await plugin({ id: 'unsupported', sdk: 1 }, 'throw new Error("unexpected import")');
  const profile: Profile = { sdk: 2 as const, name: 'fixture', plugins: [a] };
  assert.throws(() => resolveProfile(filename, profile), /Missing required TreeSeed service: b/);
  assert.throws(() => resolveProfile(filename, { ...profile, plugins: [a, b] }), /Cyclic plugin dependencies/);
  assert.throws(() => resolveProfile(filename, { ...profile, plugins: [a, incompatible] }), /requires SDK 1/);
});

test('startup failure disposes the already-mounted providers', async t => {
  const { directory, filename, plugin } = await fixture(t);
  const marker = join(directory, 'disposed');
  const provider = await plugin({ id: 'provider', provides: ['first'] }, `
    import { writeFile } from 'node:fs/promises';
    export default { mount(ctx) {
      ctx.effect(() => () => writeFile(${JSON.stringify(marker)}, 'done'));
      ctx.provide('first', true);
    } };
  `);
  const broken = await plugin({ id: 'broken', requires: ['first'] }, 'export default { mount() { throw new Error("startup fixture") } }');
  await assert.rejects(mountProfile(resolveProfile(filename, { sdk: 2 as const, name: 'fixture', plugins: [provider, broken] })), /broken failed: startup fixture/);
  assert.equal(await readFile(marker, 'utf8'), 'done');
});
