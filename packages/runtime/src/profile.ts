import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { loadContracts, type ContractFile } from '../../sdk/src/contracts.ts';
import { isBuiltInCommand } from '../../../apps/cli/src/catalog.ts';
import { checkedManifest, checkedProfile, checkPluginConfig, type Profile, type Selection } from '../../sdk/src/catalog.ts';
import { sdkVersion, type PluginManifest, type ProductCatalogs, type RouteContribution } from '../../sdk/src/sdk.ts';

export type { Profile, Selection } from '../../sdk/src/catalog.ts';

type ResolvedPlugin = { manifest: PluginManifest; entry: string; boundary: string; location: string; config?: unknown };
export type PluginPlan = {
  name: string; profile: Profile; plugins: ResolvedPlugin[]; routes: RouteContribution[]; digest: string; webDirectory?: URL;
  operations: { id: string; owner: string; replace: boolean }[];
  commands: { id: string; owner: string; requires: string[] }[];
  migrations: { id: string; filename: string; checksum: string }[];
  catalogs?: ProductCatalogs;
  root: string;
  productionFiles: ReadonlySet<string>;
  extensionFiles: ReadonlySet<string>;
};

const installedRoot = new URL('../../../', import.meta.url);
const packageName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const exactVersion = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
function readJson(filename: string): unknown {
  return JSON.parse(readFileSync(filename, 'utf8'));
}

export function readProfile(filename: string): Profile {
  return checkedProfile(readJson(filename));
}

function inside(root: string, directory: string, path: string) {
  if (!path.startsWith('./')) throw new Error(`Plugin entry must use a relative ./ path: ${path}`);
  const target = realpathSync(resolve(directory, path));
  const child = relative(root, target);
  if (child === '..' || child.startsWith('..' + sep) || isAbsolute(child)) throw new Error(`Plugin path leaves its package: ${path}`);
  return target;
}

function resolvePlugin(root: string, directory: string, chosen: Selection): ResolvedPlugin {
  let filename: string;
  let boundary = root;
  if ('core' in chosen) {
    boundary = fileURLToPath(installedRoot);
    filename = inside(boundary, boundary, './plugins/treeseed-plugin-' + chosen.core + '.json');
  } else if ('manifest' in chosen) {
    filename = inside(root, directory, chosen.manifest);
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
  const manifest = checkedManifest(readJson(filename), filename);
  if (manifest.sdk !== sdkVersion) throw new Error(`Plugin ${manifest.id} requires SDK ${manifest.sdk}; this runtime provides ${sdkVersion}.`);
  const config = 'config' in chosen ? chosen.config : undefined;
  checkPluginConfig(manifest, config);
  const location = dirname(filename);
  return { manifest, boundary, location, entry: inside(boundary, location, manifest.entry), config: config ?? {} };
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

function productionInputs(path: string): string[] {
  if (statSync(path).isFile()) return [path];
  const entries = readdirSync(path, { recursive: true, withFileTypes: true });
  if (entries.some(entry => entry.isSymbolicLink())) throw new Error('Plugin inputs may not include symbolic links.');
  return entries.filter(entry => entry.isFile()).map(entry => resolve(entry.parentPath, entry.name)).sort();
}

export function checkProductionInput(plan: PluginPlan, filename: string) {
  const source = realpathSync(filename);
  if (plan.productionFiles.has(source)) return;
  if (source.startsWith(resolve(plan.root, 'node_modules') + sep)) return;
  // The SDK can be run from its source checkout while building a separate local profile.
  if (source.startsWith(fileURLToPath(installedRoot))) return;
  throw new Error(`Undeclared TreeSeed production input: ${filename}.`);
}

export function readProductContracts(catalogs: ProductCatalogs) {
  const files: Record<ContractFile, string> = {
    'sitemap.yaml': catalogs.sitemap, 'openapi.yaml': catalogs.openapi, 'mcp.yaml': catalogs.mcp,
  };
  return loadContracts(filename => parse(readFileSync(files[filename], 'utf8')));
}

function profileChain(root: string, filename: string, profile: Profile) {
  const layers = [{ profile, boundary: root, directory: dirname(resolve(filename)) }];
  const seen = new Set<string>([resolve(filename)]);
  while (layers[0]!.profile.extends) {
    const layer = layers[0]!;
    const parent = layer.profile.extends!;
    const boundary = parent === 'publication' ? fileURLToPath(installedRoot) : layer.boundary;
    const source = parent === 'publication'
      ? fileURLToPath(new URL('treeseed.json', installedRoot))
      : inside(boundary, layer.directory, parent);
    if (seen.has(source)) throw new Error('Cyclic TreeSeed profile inheritance.');
    seen.add(source);
    layers.unshift({ profile: readProfile(source), boundary, directory: dirname(source) });
  }
  return layers;
}

export function resolveProfile(filename: string, profile = readProfile(filename)): PluginPlan {
  checkedProfile(profile);
  const root = realpathSync(dirname(resolve(filename)));
  const layers = profileChain(root, filename, profile);
  const plugins = layers.flatMap(layer => (layer.profile.plugins ?? []).map(chosen =>
    resolvePlugin(layer.boundary, layer.directory, chosen)));
  const product = layers.findLast(layer => layer.profile.product);
  if (product) plugins.push(resolvePlugin(product.boundary, product.directory, product.profile.product!));
  if (new Set(plugins.map(plugin => plugin.manifest.id)).size !== plugins.length) throw new Error('Duplicate plugin ID.');
  const used = new Set<string>();
  const replacements = Object.assign({}, ...layers.map(layer => layer.profile.replace ?? {}));
  const services = select(plugins, 'service', replacements, used);
  const ordered = orderPlugins(plugins, services, layers.flatMap(layer => layer.profile.required ?? []));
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
    if (!/^[a-z][a-z0-9-]*(?: [a-z][a-z0-9-]*)*$/.test(id) || isBuiltInCommand(id.split(' '))) throw new Error(`Invalid TreeSeed command: ${id}.`);
    const requires = manifest.commandRequires?.[id] ?? manifest.requires ?? [];
    for (const service of requires) {
      if (!services.has(service)) throw new Error(`Command ${id} requires missing service ${service}.`);
    }
    return { id, owner: manifest.id, requires };
  }));
  if (new Set(commands.map(command => command.id)).size !== commands.length) throw new Error('Duplicate plugin command.');
  const migrations = ordered.flatMap(({ manifest, boundary, location }) => (manifest.migrations ?? []).map(path => {
    const name = path.split('/').at(-1)!;
    if (!/^\d{3}_[a-z_]+\.sql$/.test(name)) throw new Error(`Invalid migration name: ${name}.`);
    const filename = inside(boundary, location, path);
    return { id: `${manifest.id}/${name}`, filename, checksum: fileHash(filename) };
  }));
  if (new Set(migrations.map(item => item.id)).size !== migrations.length) throw new Error('Duplicate migration ID.');
  const catalogSelections = ordered.flatMap(({ manifest, boundary, location }) => manifest.catalogs ? [{
    sitemap: inside(boundary, location, manifest.catalogs.sitemap),
    openapi: inside(boundary, location, manifest.catalogs.openapi),
    mcp: inside(boundary, location, manifest.catalogs.mcp),
  }] : []);
  if (catalogSelections.length > 1) throw new Error('Select one product catalog.');
  const catalogs = catalogSelections[0];
  const transportCount = ordered.filter(({ manifest }) => manifest.transport).length;
  if (catalogs && transportCount !== 1) throw new Error('A product catalog requires exactly one transport policy.');
  if (catalogs) {
    const contracts = readProductContracts(catalogs);
    const natives = ordered.flatMap(({ manifest }) => manifest.native ?? []);
    if (new Set(natives.map(item => item.id)).size !== natives.length ||
        new Set(natives.map(item => `${item.method} ${item.path.replace(/\{[^}]+\}/g, '{}')}`)).size !== natives.length) {
      throw new Error('Duplicate native request handler.');
    }
    for (const route of routes) {
      const approved = contracts.routes[route.id]?.path.replace(/\{([^}]+)\}/g, '[$1]');
      if (approved !== route.pattern && !(route.id === 'not-found' && route.pattern === '/404')) {
        throw new Error(`TreeSeed route ${route.id} differs from the product sitemap.`);
      }
    }
    for (const [id, route] of Object.entries(contracts.routes)) {
      if (!routes.some(item => item.id === id) && !natives.some(item => item.id === id && item.path === route.path)) {
        throw new Error(`Missing route contribution: ${id}.`);
      }
    }
    for (const item of natives) {
      if (item.fallthrough && item.method !== 'GET') throw new Error(`Only native GET handlers can fall through to an Astro page: ${item.id}.`);
      const page = item.path.replace(/\{([^}]+)\}/g, '[$1]');
      if (item.method === 'GET' && routes.some(route => route.pattern === page) && !item.fallthrough) {
        throw new Error(`Native handler ${item.id} must declare page fallthrough.`);
      }
    }
    const declared = new Set(operations.map(operation => operation.id));
    if (declared.size !== contracts.operations.size || [...contracts.operations.keys()].some(id => !declared.has(id))) {
      throw new Error('Declared operations differ from the product catalog.');
    }
  }
  const patterns = routes.map(route => route.pattern.replace(/\[[^\]]+\]/g, part => part.startsWith('[...') ? '[...]' : '[]'));
  if (new Set(patterns).size !== patterns.length) throw new Error('Duplicate browser route pattern.');
  const lockedInputs = ordered.map(({ manifest, boundary, location, entry }) => ({
    boundary, entry, files: (manifest.inputs ?? []).flatMap(path => productionInputs(inside(boundary, location, path))),
  }));
  const productionFiles = new Set([...lockedInputs.flatMap(({ entry, files }) => [entry, ...files]),
    ...routes.map(route => route.entrypoint)]);
  const extensionFiles = new Set(lockedInputs.filter(({ boundary }) => boundary === root)
    .flatMap(({ entry, files }) => [entry, ...files]));
  const npmLock = resolve(root, 'package-lock.json');
  const digest = createHash('sha256').update(JSON.stringify({
    profiles: layers.map(layer => layer.profile),
    sdkRelease: (readJson(fileURLToPath(new URL('packages/sdk/package.json', installedRoot))) as { version: string }).version,
    ...(migrations.length && { migrations: migrations.map(({ id, checksum }) => ({ id, checksum })) }),
    ...(catalogs && { catalogs: Object.values(catalogs).map(fileHash) }),
    inputs: lockedInputs.map(({ boundary, files }) => files.map(file => [relative(boundary, file), fileHash(file)])),
    manifests: plugins.map(({ manifest, entry }) => ({ manifest, entryHash: fileHash(entry) })),
    routeHashes: routes.map(route => fileHash(route.entrypoint)),
    npmLock: existsSync(npmLock) ? readFileSync(npmLock, 'utf8') : null,
  })).digest('hex');
  const webDirectory = catalogs || routes.length ? pathToFileURL(resolve(root, 'dist/client') + sep) : undefined;
  return { name: profile.name, root, profile, plugins: ordered, routes, operations, commands, migrations, digest, webDirectory, catalogs, productionFiles, extensionFiles };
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
  return { version: 4, ...describeProfile(plan), profile: plan.profile };
}

export function checkProfileLock(filename: string, plan: PluginPlan) {
  if (JSON.stringify(readJson(lockPath(filename))) !== JSON.stringify(profileLock(plan))) {
    throw new Error('TreeSeed profile lock differs from the resolved profile. Run trsd plugin build and review the change.');
  }
}

export function resolveLockedProfile(filename: string): PluginPlan {
  const lock = readJson(lockPath(filename)) as { version?: number; profile?: Profile } | null;
  if (lock?.version !== 4 || !lock.profile) throw new Error('Run trsd plugin build to create a deployable TreeSeed profile lock.');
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
