#!/usr/bin/env node
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { checkProfileLock, describeProfile, lockPath, profileLock, readProfile, resolveLockedProfile, resolveProfile, type Profile } from './profile.ts';
import { serveProfile } from './runtime.ts';

const usage = 'trsd [--profile treeseed.json] init [--bundle publishing] | plugin <list|inspect|add|update|remove|build|check> | serve';

function replaceFile(filename: string, content: unknown) {
  const scratch = resolve(dirname(filename), '.' + basename(filename) + '.' + randomUUID());
  writeFileSync(scratch, JSON.stringify(content, null, 2) + '\n', { flag: 'wx' });
  try {
    renameSync(scratch, filename);
  } catch (error) {
    unlinkSync(scratch);
    throw error;
  }
}

function writeProfile(filename: string, action: () => void) {
  // An OS-backed transaction releases the writer lock even if the CLI is killed.
  const writer = new DatabaseSync(lockPath(filename) + '.writer.sqlite', { timeout: 5_000 });
  try {
    writer.exec('BEGIN IMMEDIATE');
    action();
    writer.exec('COMMIT');
  } finally {
    writer.close();
  }
}

function edit(profile: Profile, operation: string, spec: string, config?: string) {
  const [selection, plugin, ...extra] = spec.split('#');
  const [name, version] = selection!.split(/@(?=[^/@]+$)/);
  const local = name?.startsWith('./');
  if (extra.length || (plugin !== undefined && (!plugin || local))) throw new Error('Use <package>@<version>#<plugin> for a named package manifest.');
  const candidate = local ? { manifest: name! } : { package: name!, version: version!, ...(plugin && { plugin }) };
  const entries = [...profile.plugins ?? []];
  const index = entries.findIndex(entry => 'manifest' in entry ? entry.manifest === name : entry.package === name && entry.plugin === plugin);
  if (operation === 'add' && index >= 0) throw new Error('Plugin already selected.');
  if (operation !== 'add' && index < 0) throw new Error('Plugin is not selected in this profile.');
  if (operation === 'remove') entries.splice(index, 1);
  else {
    const options = config === undefined ? entries[index]?.config : JSON.parse(config);
    const entry = options === undefined ? candidate : { ...candidate, config: options };
    if (operation === 'add') entries.push(entry);
    else entries[index] = entry;
  }
  return { ...profile, plugins: entries };
}

function initialProfile(bundle?: string): Profile {
  if (bundle === undefined) return { name: 'treeseed', base: [] };
  if (bundle !== 'publishing') throw new Error('The available TreeSeed base bundle is publishing.');
  const { name, version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { name: string; version: string };
  return {
    name: 'treeseed',
    base: ['database', 'policy', 'records', 'identity', 'presentation', 'web'].map(service => ({ package: name, version, plugin: 'publishing-' + service })),
    required: ['treeseedApplication'],
  };
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      profile: { type: 'string', default: 'treeseed.json' }, config: { type: 'string' },
      bundle: { type: 'string' }, help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: true,
  });
  const [command, operation, argument, ...extra] = positionals;
  const filename = resolve(values.profile);
  if (values.help || !command) return void console.log(usage);
  if (extra.length) throw new Error(usage);
  if (command === 'init' && !operation) {
    writeFileSync(filename, JSON.stringify(initialProfile(values.bundle), null, 2) + '\n', { flag: 'wx' });
    return;
  }
  if (command === 'serve' && !operation) {
    return serveProfile(resolveLockedProfile(filename));
  }
  if (command !== 'plugin') throw new Error(usage);
  if (operation === 'list' || operation === 'inspect' || operation === 'check') {
    const plan = resolveProfile(filename);
    if (operation === 'check') checkProfileLock(filename, plan);
    const info = describeProfile(plan);
    console.log(JSON.stringify(operation === 'list' ? info.plugins : info, null, 2));
    return;
  }
  if (operation === 'build') {
    writeProfile(filename, () => replaceFile(lockPath(filename), profileLock(resolveProfile(filename))));
    return;
  }
  if (argument && ['add', 'update', 'remove'].includes(operation ?? '')) {
    writeProfile(filename, () => {
      const proposed = edit(readProfile(filename), operation!, argument, values.config);
      resolveProfile(filename, proposed);
      replaceFile(filename, proposed);
    });
    return;
  }
  throw new Error(usage);
}

await main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
