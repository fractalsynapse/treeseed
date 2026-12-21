#!/usr/bin/env node
import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { parseDocument, stringify } from 'yaml';
import { checkProfileLock, describeProfile, lockPath, profileFile, profileLock, profileNames, readProfile,
  resolveLockedProfile, resolveProfile, type Profile } from '../../../packages/runtime/src/profile.ts';
import { migrateProfile, runPluginCommand, serveProfile } from '../../../packages/runtime/src/runtime.ts';
import { buildWeb } from '../../web/src/build.ts';
import { deploymentCommand } from './deployment/main.ts';
import { cliUsage as usage, isBuiltInCommand, isProfileEdit, type ProfileEdit } from './catalog.ts';

function replaceFile(filename: string, content: unknown) {
  const scratch = resolve(dirname(filename), '.' + basename(filename) + '.' + randomUUID());
  writeFileSync(scratch, stringify(content, { lineWidth: 0 }), { flag: 'wx' });
  try {
    renameSync(scratch, filename);
  } catch (error) {
    unlinkSync(scratch);
    throw error;
  }
}

async function writeProfile(filename: string, action: () => Promise<void>) {
  // An OS-backed transaction releases the writer lock even if the CLI is killed.
  const writer = new DatabaseSync(lockPath(filename) + '.writer.sqlite', { timeout: 5_000 });
  try {
    writer.exec('BEGIN IMMEDIATE');
    await action();
    writer.exec('COMMIT');
  } finally {
    writer.close();
  }
}

function edit(profile: Profile, operation: ProfileEdit, id: string, name?: string, rawConfig?: string): Profile {
  const patches = [...profile.patches ?? []];
  const configDoc = rawConfig === undefined ? undefined : parseDocument(rawConfig, { schema: 'core' });
  if (configDoc?.errors.length || configDoc?.warnings.length) throw new Error('Invalid YAML plugin config.');
  const config = configDoc ? { config: configDoc.toJS({ maxAliasCount: 0 }) } : {};
  if (operation === 'add') {
    if (!name) throw new Error('Use plugin add <id> <module> [--config <yaml>].');
    patches.push({ insert: [{ id, name, ...config }] });
  } else if (operation === 'remove') {
    if (name || configDoc) throw new Error('Use plugin remove <id>.');
    patches.push({ id, disabled: true });
  } else {
    if (name || !configDoc) throw new Error('Use plugin update <id> --config <yaml>. Change module exports in the profile and package versions with npm.');
    patches.push({ id, ...config });
  }
  return { ...profile, patches };
}

async function main() {
  const args = process.argv.slice(2);
  const root = process.cwd();
  const names = profileNames(root);
  if (args[0] === 'profile' && args[1] === 'list' && args.length === 2) {
    console.log(names.join('\n'));
    return;
  }
  let selection = process.env.TREESEED_PROFILE;
  if (args[0] === '--profile' || args[0]?.startsWith('--profile=')) {
    const option = args.shift()!;
    selection = option === '--profile' ? args.shift() : option.slice('--profile='.length);
    if (!selection) throw new Error('Choose a TreeSeed profile name.');
  }
  const head = args[0];
  if (head === 'deployment') return deploymentCommand(args.slice(1), root);
  if (!selection && names.length > 1 && head && !['--help', '-h'].includes(head)) {
    throw new Error(`Select a TreeSeed profile with --profile (${names.join(', ')}).`);
  }
  const filename = profileFile(root, selection ?? names[0] ?? 'publication');
  if (!head || head === '--help' || head === '-h') {
    console.log(usage);
    if ((selection || names.length === 1) && existsSync(filename)) {
      const { commands } = await resolveProfile(filename);
      if (commands.length) console.log(commands.map(({ id }) => `  trsd ${id}`).join('\n'));
    }
    return;
  }
  if (!isBuiltInCommand(args)) {
    const plan = await resolveLockedProfile(filename);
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
  const [command, operation, argument, module, ...extra] = positionals;
  if (values.help) return void console.log(usage);
  if (extra.length || (module && !(command === 'plugin' && operation === 'add'))) throw new Error(usage);
  if (command === 'init' && !operation) {
    const profile: Profile = { bundles: ['@fractalsynapse/treeseed/profiles/publication'] };
    mkdirSync(dirname(filename), { recursive: true });
    writeFileSync(filename, stringify(profile), { flag: 'wx' });
    return;
  }
  if (command === 'serve' && !operation) return serveProfile(await resolveLockedProfile(filename));
  if (command === 'migrate' && !operation) return migrateProfile(await resolveLockedProfile(filename));
  if (command === 'build' && !operation) return buildWeb(await resolveLockedProfile(filename));
  if (command !== 'plugin') throw new Error(usage);
  if (operation === 'list' || operation === 'inspect' || operation === 'check') {
    const plan = await resolveProfile(filename);
    if (operation === 'check') checkProfileLock(filename, plan);
    const info = describeProfile(plan);
    console.log(JSON.stringify(operation === 'list' ? info.plugins : info, null, 2));
    return;
  }
  if (operation === 'build') {
    await writeProfile(filename, async () => replaceFile(lockPath(filename), profileLock(await resolveProfile(filename))));
    return;
  }
  if (argument && isProfileEdit(operation)) {
    await writeProfile(filename, async () => {
      const proposed = edit(readProfile(filename), operation, argument, module, values.config);
      await resolveProfile(filename, proposed);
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
