import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { parseDocument } from 'yaml';

export const profileName = /^[a-z][a-z0-9-]*$/;
export type Registration = { id: string; name: string; config?: unknown; disabled?: boolean };
export type ProfilePatch = { insert: Registration[] } | { id: string; config?: unknown; disabled?: boolean };
export type Profile = {
  bundles?: string[];
  patches?: ProfilePatch[];
  required?: string[];
  replace?: Record<string, string>;
};

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function name(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function names(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(name) && new Set(value).size === value.length;
}

function keys(value: Record<string, unknown>, fields: string[]) {
  return Object.keys(value).every(key => fields.includes(key));
}

function patch(value: unknown): value is ProfilePatch {
  if (!object(value)) return false;
  if ('insert' in value) {
    return keys(value, ['insert']) && Array.isArray(value.insert) && value.insert.length > 0 &&
      value.insert.every(row => object(row) && name(row.name) && registration(row, true));
  }
  return registration(value, false) && ('config' in value || 'disabled' in value);
}

function registration(value: Record<string, unknown>, insert: boolean) {
  return keys(value, ['id', 'config', 'disabled', ...(insert ? ['name'] : [])]) &&
    name(value.id) && profileName.test(value.id) && (!('disabled' in value) || typeof value.disabled === 'boolean');
}

export function readYaml(filename: string): unknown {
  const doc = parseDocument(readFileSync(filename, 'utf8'), { version: '1.2', schema: 'core' });
  const issue = [...doc.errors, ...doc.warnings][0];
  if (issue) throw new Error(`Invalid YAML in ${filename}: ${issue.message}`);
  return doc.toJS({ maxAliasCount: 0 });
}

function checkedProfile(value: unknown, filename: string): Profile {
  if (!object(value) || !keys(value, ['bundles', 'patches', 'required', 'replace']) ||
      ('bundles' in value && !names(value.bundles)) || ('required' in value && !names(value.required)) ||
      ('patches' in value && (!Array.isArray(value.patches) || !value.patches.every(patch))) ||
      ('replace' in value && (!object(value.replace) || !Object.values(value.replace).every(name)))) {
    throw new Error(`Invalid TreeSeed profile in ${filename}. Check bundles, Cordis patches, required services and replacements.`);
  }
  return value as Profile;
}

export function readProfile(filename: string): Profile {
  return checkedProfile(readYaml(filename), filename);
}

export function profileFile(root: string, name: string) {
  if (!profileName.test(name)) throw new Error(`Invalid TreeSeed profile name: ${name}.`);
  return resolve(root, 'profiles', name, 'cordis.yml');
}

export function profileNames(root: string) {
  const folder = resolve(root, 'profiles');
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter(name => profileName.test(name) && existsSync(profileFile(root, name))).sort();
}

export function profileRoot(filename: string) {
  const directory = dirname(filename);
  if (basename(filename) !== 'cordis.yml' || basename(dirname(directory)) !== 'profiles') {
    throw new Error('TreeSeed profiles belong in profiles/<name>/cordis.yml.');
  }
  return realpathSync(resolve(directory, '../..'));
}

export function inside(root: string, directory: string, path: string) {
  if (!path.startsWith('./') && !path.startsWith('../')) throw new Error(`Expected a relative plugin path: ${path}`);
  const target = realpathSync(resolve(directory, path));
  const child = relative(root, target);
  if (child === '..' || child.startsWith('..' + sep) || isAbsolute(child)) throw new Error(`Plugin path leaves its package: ${path}`);
  return target;
}

export function installed(root: string, specifier: string) {
  const match = /^(?<package>@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*|[a-z0-9][a-z0-9._-]*)(?:\/[\w./-]+)?$/.exec(specifier);
  if (!match || specifier.split('/').some(part => part === '.' || part === '..')) {
    throw new Error(`Use an installed package export or a relative path: ${specifier}`);
  }
  const require = createRequire(resolve(root, 'package.json'));
  // Resolve from the declaring project's package without booting its module.
  const hook = registerHooks({ resolve(id, ctx, next) {
    if (id !== specifier || !ctx.conditions.includes('require')) return next(id, ctx);
    return next(id, { ...ctx, conditions: [...ctx.conditions.filter(value => value !== 'require'), 'import'] });
  } });
  let file: string;
  try {
    file = realpathSync(require.resolve(specifier));
  } finally {
    hook.deregister();
  }
  const expected = match.groups!.package;
  const modules = resolve(root, 'node_modules') + sep;
  if (!file.startsWith(modules)) throw new Error(`Install ${expected} in the deployment project before resolving ${specifier}.`);
  let boundary = dirname(file);
  for (; boundary.startsWith(modules); boundary = dirname(boundary)) {
    const metadata = resolve(boundary, 'package.json');
    if (!existsSync(metadata)) continue;
    const pkg = JSON.parse(readFileSync(metadata, 'utf8')) as { name?: string; version?: string };
    if (pkg.name === expected && pkg.version) return { file, boundary, version: pkg.version };
  }
  throw new Error(`Missing package identity for ${specifier}.`);
}

export type ProfileLayer = { profile: Profile; file: string; boundary: string; version?: string };
export function composeProfile(layer: ProfileLayer) {
  const layers: ProfileLayer[] = [];
  const seen = new Set<string>();
  const visiting = new Set<string>();

  function visit(layer: ProfileLayer) {
    if (visiting.has(layer.file)) throw new Error(`Cyclic TreeSeed bundle: ${layer.file}.`);
    if (seen.has(layer.file)) return;
    visiting.add(layer.file);
    for (const bundle of layer.profile.bundles ?? []) {
      const parent = bundle.startsWith('.') ?
        { file: inside(layer.boundary, dirname(layer.file), bundle), boundary: layer.boundary } :
        installed(layer.boundary, bundle);
      if (!/\.ya?ml$/.test(parent.file)) throw new Error(`Bundle must export a YAML profile: ${bundle}.`);
      visit({ ...parent, profile: readProfile(parent.file) });
    }
    visiting.delete(layer.file);
    seen.add(layer.file);
    layers.push(layer);
  }

  visit({ ...layer, profile: checkedProfile(layer.profile, layer.file) });
  const entries = new Map<string, { row: Registration; layer: ProfileLayer }>();
  for (const layer of layers) {
    for (const patch of layer.profile.patches ?? []) {
      if ('insert' in patch) {
        for (const row of patch.insert) {
          if (entries.has(row.id)) throw new Error(`Duplicate plugin ID: ${row.id}.`);
          entries.set(row.id, { row, layer });
        }
      } else {
        const entry = entries.get(patch.id);
        if (!entry) throw new Error(`Unknown plugin patch target: ${patch.id}.`);
        entry.row = { ...entry.row, ...patch };
      }
    }
  }
  return { layers, entries: [...entries.values()].filter(({ row }) => !row.disabled) };
}

export function pluginFile({ row, layer }: { row: Registration; layer: ProfileLayer }) {
  return row.name.startsWith('.') ?
    { file: inside(layer.boundary, dirname(layer.file), row.name), boundary: layer.boundary, version: layer.version } :
    installed(layer.boundary, row.name);
}
