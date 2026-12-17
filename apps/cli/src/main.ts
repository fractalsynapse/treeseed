#!/usr/bin/env node
import { readFileSync, existsSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { checkProfileLock, describeProfile, lockPath, profileLock, readProfile, resolveLockedProfile, resolveProfile, type Profile } from '../../../packages/runtime/src/profile.ts';
import { migrateProfile, runPluginCommand, serveProfile } from '../../../packages/runtime/src/runtime.ts';
import { buildWeb } from '../../web/src/build.ts';
import { cliUsage as usage, isBuiltInCommand, isProfileEdit, type ProfileEdit } from './catalog.ts';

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

function edit(profile: Profile, operation: ProfileEdit, spec: string, config?: string) {
  const [selection, plugin, ...extra] = spec.split('#');
  const [name, version] = selection!.split(/@(?=[^/@]+$)/);
  const local = name?.startsWith('./');
  if (extra.length || (plugin !== undefined && (!plugin || local))) throw new Error('Use <package>@<version>#<plugin> for a named package manifest.');
  const candidate = local ? { manifest: name! } : { package: name!, version: version!, ...(plugin && { plugin }) };
  const entries = [...profile.plugins ?? []];
  const index = entries.findIndex(entry => 'manifest' in entry ? entry.manifest === name : 'package' in entry && entry.package === name && entry.plugin === plugin);
  if (operation === 'add' && index >= 0) throw new Error('Plugin already selected.');
  if (operation !== 'add' && index < 0) throw new Error('Plugin is not selected in this profile.');
  if (operation === 'remove') entries.splice(index, 1);
  else {
    const previous = entries[index];
    const options = config === undefined ? previous && 'config' in previous ? previous.config : undefined : JSON.parse(config);
    const entry = options === undefined ? candidate : { ...candidate, config: options };
    if (operation === 'add') entries.push(entry);
    else entries[index] = entry;
  }
  return { ...profile, plugins: entries };
}

async function main() {
  const args = process.argv.slice(2);
  let filename = resolve('treeseed.json');
  if (args[0] === '--profile' || args[0]?.startsWith('--profile=')) {
    const option = args.shift()!;
    const value = option === '--profile' ? args.shift() : option.slice('--profile='.length);
    if (!value) throw new Error('Choose a profile filename.');
    filename = resolve(value);
  }
  const head = args[0];
  if (!head || head === '--help' || head === '-h') {
    console.log(usage);
    if (existsSync(filename)) {
      const commands = resolveProfile(filename).commands;
      if (commands.length) console.log(commands.map(({ id }) => `  trsd ${id}`).join('\n'));
    }
    return;
  }
  if (!isBuiltInCommand(args)) {
    const plan = resolveLockedProfile(filename);
    const command = plan.commands
      .map(({ id }) => ({ id, words: id.split(' ') }))
      .filter(({ words }) => words.every((word, index) => args[index] === word))
      .sort((left, right) => right.words.length - left.words.length)[0];
    if (!command) throw new Error(`Unknown TreeSeed command: ${args.join(' ')}.`);
    return runPluginCommand(plan, command.id, args.slice(command.words.length));
  }
  const { values, positionals } = parseArgs({
    args, options: { config: { type: 'string' }, help: { type: 'boolean', short: 'h' } }, allowPositionals: true,
  });
  const [command, operation, argument, ...extra] = positionals;
  if (values.help) return void console.log(usage);
  if (extra.length) throw new Error(usage);
  if (command === 'init' && !operation) {
    const profile: Profile = { sdk: 2, name: 'treeseed', extends: 'publication' };
    writeFileSync(filename, JSON.stringify(profile, null, 2) + '\n', { flag: 'wx' });
    return;
  }
  if (command === 'serve' && !operation) {
    return serveProfile(resolveLockedProfile(filename));
  }
  if (command === 'migrate' && !operation) return migrateProfile(resolveLockedProfile(filename));
  if (command === 'build' && !operation) return buildWeb(filename, resolveLockedProfile(filename));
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
  if (argument && isProfileEdit(operation)) {
    writeProfile(filename, () => {
      const proposed = edit(readProfile(filename), operation, argument, values.config);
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
