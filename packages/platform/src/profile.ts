import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { publishingBundle, publishingBundleVersion } from './bundle.ts';
import AjvDefault, { type Ajv as AjvInstance } from 'ajv';
import { sdkVersion, type PluginManifest, type RouteContribution } from './sdk.ts';

export type Selection = { manifest: string; config?: unknown }
  | { package: string; version: string; plugin?: string; config?: unknown };
export type Profile = {
  name: string;
  webBuild?: boolean;
  bundle?: 'publishing';
  base?: Selection[];
  plugins?: Selection[];
  replace?: Record<string, string>;
  required?: string[];
};
type ResolvedPlugin = { manifest: PluginManifest; entry: string; boundary: string; location: string; config?: unknown };
export type PluginPlan = {
  name: string; profile: Profile; plugins: ResolvedPlugin[]; routes: RouteContribution[]; digest: string; webDirectory?: URL;
  operations: { id: string; owner: string; replace: boolean }[];
  commands: { id: string; owner: string }[];
  migrations: { id: string; filename: string; checksum: string }[];
  web?: NonNullable<PluginManifest['web']>;
  root: string;
};

const localName = /^[a-z][a-z0-9-]{0,78}$/;
const packageName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const exactVersion = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const ajv = new (AjvDefault as unknown as new (options: object) => AjvInstance)({ allErrors: true, strict: true });
const string = { type: 'string', minLength: 1 };
const names = { type: 'array', items: string, uniqueItems: true };
const selection = { oneOf: [
  { type: 'object', required: ['manifest'], properties: { manifest: string, config: {} }, additionalProperties: false },
  { type: 'object', required: ['package', 'version'], properties: {
    package: string, version: string, plugin: { type: 'string', pattern: localName.source }, config: {},
  }, additionalProperties: false },
] };
const validateProfile = ajv.compile<Profile>({
  type: 'object', required: ['name'], additionalProperties: false,
  oneOf: [
    { required: ['base'], properties: { base: {} } },
    { required: ['bundle'], properties: { bundle: {} } },
  ],
  properties: {
    name: { type: 'string', pattern: localName.source }, webBuild: { type: 'boolean' }, base: { type: 'array', items: selection },
    bundle: { const: 'publishing' }, plugins: { type: 'array', items: selection }, replace: { type: 'object', additionalProperties: string }, required: names,
  },
});
const validateManifest = ajv.compile<PluginManifest>({
  type: 'object', required: ['id', 'sdk', 'entry'], additionalProperties: false,
  properties: {
    id: { type: 'string', pattern: localName.source }, sdk: { type: 'integer' }, entry: string,
    requires: names, provides: names, operations: names, commands: names, migrations: names, prepare: { type: 'boolean' },
    web: { type: 'object', required: ['source', 'sitemap'], additionalProperties: false,
      properties: { source: string, sitemap: string, catalogs: names } },
    configSchema: { anyOf: [{ type: 'object' }, { type: 'boolean' }] },
    routes: { type: 'array', items: {
      type: 'object', required: ['id', 'pattern', 'entrypoint'], additionalProperties: false,
      properties: { id: string, pattern: { type: 'string', pattern: '^/' }, entrypoint: string },
    } },
  },
});

function readJson(filename: string): unknown {
  return JSON.parse(readFileSync(filename, 'utf8'));
}

export function readProfile(filename: string): Profile {
  const value = readJson(filename);
  if (!validateProfile(value)) throw new Error(`Invalid TreeSeed profile: ${ajv.errorsText(validateProfile.errors)}`);
  return value;
}

function inside(root: string, directory: string, path: string) {
  if (!path.startsWith('./')) throw new Error(`Plugin entry must use a relative ./ path: ${path}`);
  const target = realpathSync(resolve(directory, path));
  const child = relative(root, target);
  if (child === '..' || child.startsWith('..' + sep) || isAbsolute(child)) throw new Error(`Plugin path leaves its package: ${path}`);
  return target;
}

function resolvePlugin(root: string, chosen: Selection, bundled = false): ResolvedPlugin {
  let filename: string;
  let boundary = root;
  if ('manifest' in chosen) {
    if (bundled) {
      boundary = fileURLToPath(new URL('../', import.meta.url));
      filename = inside(boundary, boundary, './' + relative(boundary, chosen.manifest));
    } else filename = inside(root, root, chosen.manifest);
  } else {
    const { package: name, version } = chosen;
    if (!packageName.test(name) || !exactVersion.test(version)) throw new Error('Use a package name and an exact version.');
    const require = createRequire(resolve(root, 'package.json'));
    const packageFile = require.resolve(name + '/package.json');
    const installed = readJson(packageFile) as { name: string; version: string };
    if (installed.name !== name || installed.version !== version) throw new Error(`Install ${name}@${version} before building the profile.`);
    boundary = dirname(packageFile);
    const suffix = chosen.plugin ? '-' + chosen.plugin : '';
    const manifestUrl = require.resolve(name + '/treeseed-plugin' + suffix + '.json');
    filename = inside(boundary, boundary, './' + relative(boundary, manifestUrl));
  }
  const manifest = readJson(filename);
  if (!validateManifest(manifest)) throw new Error(`Invalid plugin manifest ${filename}: ${ajv.errorsText(validateManifest.errors)}`);
  if (manifest.sdk !== sdkVersion) throw new Error(`Plugin ${manifest.id} requires SDK ${manifest.sdk}; this runtime provides ${sdkVersion}.`);
  if (manifest.configSchema !== undefined) {
    const validate = ajv.compile(manifest.configSchema);
    if (!validate(chosen.config ?? {})) throw new Error(`Invalid config for ${manifest.id}: ${ajv.errorsText(validate.errors)}`);
  } else if (chosen.config !== undefined) {
    throw new Error(`Plugin ${manifest.id} declares no config schema.`);
  }
  const location = dirname(filename);
  return { manifest, boundary, location, entry: inside(boundary, location, manifest.entry), config: chosen.config ?? {} };
}

function select(plugins: ResolvedPlugin[], kind: 'service' | 'route' | 'operation', replace: Record<string, string>, used: Set<string>) {
  const candidates = new Map<string, string[]>();
  for (const { manifest } of plugins) {
    const keys = kind === 'service' ? manifest.provides ?? [] :
      kind === 'operation' ? manifest.operations ?? [] : (manifest.routes ?? []).map(route => route.id);
    for (const key of keys) candidates.set(key, [...candidates.get(key) ?? [], manifest.id]);
  }
  return new Map([...candidates].map(([key, owners]) => {
    const slot = `${kind}:${key}`;
    const winner = Object.hasOwn(replace, slot) ? replace[slot] : undefined;
    if (winner) used.add(slot);
    if ((!winner && owners.length > 1) || (winner && !owners.includes(winner)) || new Set(owners).size !== owners.length) {
      throw new Error(`Select one provider for ${slot} (${owners.join(', ')}).`);
    }
    return [key, winner ?? owners[0]!];
  }));
}

function orderPlugins(plugins: ResolvedPlugin[], services: Map<string, string>, required: string[]) {
  const active = plugins.filter(({ manifest }) => {
    const provided = manifest.provides ?? [];
    const selected = provided.filter(service => services.get(service) === manifest.id);
    if (selected.length && selected.length < provided.length) throw new Error(`Replace all services from ${manifest.id} together.`);
    return !provided.length || selected.length > 0;
  });
  const remaining = new Map(active.map(plugin => [plugin.manifest.id, plugin]));
  for (const service of [...required, ...active.flatMap(plugin => plugin.manifest.requires ?? [])]) {
    if (!services.has(service)) throw new Error(`Missing required TreeSeed service: ${service}.`);
  }
  const ordered: ResolvedPlugin[] = [];
  while (remaining.size) {
    const ready = [...remaining.values()].filter(plugin =>
      (plugin.manifest.requires ?? []).every(service => !remaining.has(services.get(service)!)));
    if (!ready.length) throw new Error(`Cyclic plugin dependencies: ${[...remaining.keys()].join(', ')}.`);
    for (const plugin of ready) {
      ordered.push(plugin);
      remaining.delete(plugin.manifest.id);
    }
  }
  return ordered;
}

function fileHash(filename: string) {
  return createHash('sha256').update(readFileSync(filename)).digest('hex');
}

function webSourceHashes(directory: string) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => resolve(entry.parentPath, entry.name))
    .sort()
    .map(filename => [relative(directory, filename), fileHash(filename)]);
}

export function resolveProfile(filename: string, profile = readProfile(filename)): PluginPlan {
  if (!validateProfile(profile)) throw new Error(`Invalid TreeSeed profile: ${ajv.errorsText(validateProfile.errors)}`);
  const root = realpathSync(dirname(resolve(filename)));
  const base = profile.bundle ? publishingBundle().map(chosen => resolvePlugin(root, chosen, true))
    : (profile.base ?? []).map(chosen => resolvePlugin(root, chosen));
  const plugins = [...base, ...(profile.plugins ?? []).map(chosen => resolvePlugin(root, chosen))];
  if (new Set(plugins.map(plugin => plugin.manifest.id)).size !== plugins.length) throw new Error('Duplicate plugin ID.');
  const used = new Set<string>();
  const replacements = profile.replace ?? {};
  const services = select(plugins, 'service', replacements, used);
  const ordered = orderPlugins(plugins, services, profile.required ?? []);
  const owners = select(plugins, 'route', replacements, used);
  const operations = [...select(ordered, 'operation', replacements, used)]
    .map(([id, owner]) => ({ id, owner, replace: Object.hasOwn(replacements, `operation:${id}`) }));
  for (const key of Object.keys(replacements)) {
    if (!used.has(key)) throw new Error(`Unknown replacement: ${key}.`);
  }
  const routes = plugins.flatMap(({ manifest, boundary, location }) => (manifest.routes ?? [])
    .filter(route => owners.get(route.id) === manifest.id)
    .map(route => ({ ...route, entrypoint: inside(boundary, location, route.entrypoint) })));
  const commands = ordered.flatMap(({ manifest }) => (manifest.commands ?? []).map(id => {
    if (!/^[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)*$/.test(id)) throw new Error(`Invalid TreeSeed command: ${id}.`);
    return { id, owner: manifest.id };
  }));
  if (new Set(commands.map(command => command.id)).size !== commands.length) throw new Error('Duplicate plugin command.');
  const migrations = ordered.flatMap(({ manifest, boundary, location }) => (manifest.migrations ?? []).map(path => {
    const name = path.split('/').at(-1)!;
    if (!/^\d{3}_[a-z_]+\.sql$/.test(name)) throw new Error(`Invalid migration name: ${name}.`);
    const filename = inside(boundary, location, path);
    return { id: `${manifest.id}/${name}`, filename, checksum: fileHash(filename) };
  }));
  if (new Set(migrations.map(item => item.id)).size !== migrations.length) throw new Error('Duplicate migration ID.');
  const webContributions = ordered.flatMap(({ manifest, boundary, location }) => manifest.web ? [{
    ...manifest.web,
    source: inside(boundary, location, manifest.web.source),
    sitemap: inside(boundary, location, manifest.web.sitemap),
    catalogs: (manifest.web.catalogs ?? []).map(path => inside(boundary, location, path)),
  }] : []);
  if (webContributions.length > 1) throw new Error('Select one web source catalog.');
  const web = webContributions[0] ?? (profile.bundle ? {
    source: fileURLToPath(new URL('../assets/publishing/web/', import.meta.url)),
    sitemap: fileURLToPath(new URL('../assets/publishing/sitemap.yaml', import.meta.url)),
    catalogs: ['openapi.yaml', 'mcp.yaml'].map(name => fileURLToPath(new URL(`../assets/publishing/${name}`, import.meta.url))),
  } : undefined);
  const patterns = routes.map(route => route.pattern.replace(/\[[^\]]+\]/g, part => part.startsWith('[...') ? '[...]' : '[]'));
  if (new Set(patterns).size !== patterns.length) throw new Error('Duplicate browser route pattern.');
  const npmLock = resolve(root, 'package-lock.json');
  const digest = createHash('sha256').update(JSON.stringify({
    profile, ...(profile.bundle && { version: publishingBundleVersion() }),
    ...(migrations.length && { migrations: migrations.map(({ id, checksum }) => ({ id, checksum })) }),
    ...(web && { catalogs: [web.sitemap, ...web.catalogs].map(fileHash), webFiles: webSourceHashes(web.source) }),
    manifests: plugins.map(({ manifest, entry }) => ({ manifest, entryHash: fileHash(entry) })),
    routeHashes: routes.map(route => fileHash(route.entrypoint)),
    npmLock: existsSync(npmLock) ? readFileSync(npmLock, 'utf8') : null,
  })).digest('hex');
  const webDirectory = profile.webBuild || web || routes.length ? pathToFileURL(resolve(root, 'dist/client') + sep) : undefined;
  return { name: profile.name, root, profile, plugins: ordered, routes, operations, commands, migrations, digest, webDirectory, web };
}

export function lockPath(filename: string) {
  return filename.replace(/\.json$/, '') + '.lock.json';
}

export function describeProfile(plan: PluginPlan) {
  return { digest: plan.digest, name: plan.name, plugins: plan.plugins.map(({ manifest }) => manifest.id),
    routes: plan.routes.map(({ id, pattern }) => ({ id, pattern })),
    ...(plan.operations.length ? { operations: plan.operations } : {}),
    ...(plan.commands.length ? { commands: plan.commands } : {}),
    ...(plan.migrations.length ? { migrations: plan.migrations.map(({ id, checksum }) => ({ id, checksum })) } : {}) };
}

export function profileLock(plan: PluginPlan) {
  return { version: 2, ...describeProfile(plan), profile: plan.profile };
}

export function checkProfileLock(filename: string, plan: PluginPlan) {
  if (JSON.stringify(readJson(lockPath(filename))) !== JSON.stringify(profileLock(plan))) {
    throw new Error('TreeSeed profile lock differs from the resolved profile. Run trsd plugin build and review the change.');
  }
}

export function resolveLockedProfile(filename: string): PluginPlan {
  const lock = readJson(lockPath(filename)) as { version?: number; profile?: Profile } | null;
  if (lock?.version !== 2 || !lock.profile) throw new Error('Run trsd plugin build to create a deployable TreeSeed profile lock.');
  const plan = resolveProfile(filename, lock.profile);
  if (JSON.stringify(lock) !== JSON.stringify(profileLock(plan))) {
    throw new Error('The deployed TreeSeed profile lock differs from installed code or dependencies.');
  }
  return plan;
}

export function checkWebProfile(directory: URL, plan: PluginPlan) {
  const built = JSON.parse(readFileSync(new URL('treeseed-profile.json', directory), 'utf8')) as { digest?: string };
  if (built.digest !== plan.digest) throw new Error('The web build does not match the locked TreeSeed profile.');
}
