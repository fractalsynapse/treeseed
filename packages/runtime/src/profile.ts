import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Inject, type Component } from 'cordis';
import { parse } from 'yaml';
import { type ContractFile } from '../../sdk/src/contracts.ts';
import { assembleProductContracts } from './profile-catalogs.ts';
import { isBuiltInCommand } from '../../../apps/cli/src/catalog.ts';
import AjvDefault, { type Ajv as AjvInstance } from 'ajv';
import { composeProfile, inside, installed, pluginFile, profileRoot, readProfile, readYaml, type Profile } from './profile-source.ts';
import { sdkVersion, type Plugin, type PluginManifest, type ProductCatalogs, type NativeRoute, type RouteContribution } from '../../sdk/src/sdk.ts';

export { profileFile, profileNames, readProfile } from './profile-source.ts';
export type { Profile } from './profile-source.ts';

type ResolvedPlugin = { manifest: PluginManifest; entry: string; boundary: string; location: string; config: unknown; plugin?: Plugin; version?: string; name: string };
export type PluginPlan = {
  name: string; plugins: ResolvedPlugin[]; routes: (RouteContribution & { pattern: string })[]; digest: string; webDirectory?: URL;
  webComponents: ReadonlyMap<string, string>;
  operations: { id: string; owner: string; replace: boolean }[];
  commands: { id: string; owner: string; requires: string[] }[];
  migrations: { id: string; filename: string; checksum: string }[];
  catalogs?: ProductCatalogs;
  catalogFragments?: Partial<ProductCatalogs>[];
  transportOwner?: string;
  native: { owner: string; route: NativeRoute }[];
  root: string;
  productionFiles: ReadonlySet<string>;
  extensionFiles: ReadonlySet<string>;
};

const installedRoot = new URL('../../../', import.meta.url);
export const runtimeServices: ReadonlySet<string> = new Set(['loader', 'std:fs', 'treeseedProfile', 'treeseedMode', 'treeseedCommands']);
const ajv = new (AjvDefault as unknown as new (options: object) => AjvInstance)({ allErrors: true, strict: true });

async function resolvePlugin(selection: Parameters<typeof pluginFile>[0]): Promise<ResolvedPlugin> {
  const { file: entry, boundary, version } = pluginFile(selection);
  const { row } = selection;
  const exported = await import(pathToFileURL(entry).href) as { default?: unknown };
  let component = (exported.default ?? exported) as Component & { __esModule?: boolean; default?: Component };
  if (component.__esModule && component.default) component = component.default;
  const definition = component as Partial<Plugin>;
  if (typeof component !== 'function' && typeof definition.apply !== 'function') {
    throw new Error(`Plugin ${row.id} must export a Cordis component.`);
  }
  if (definition.sdk !== undefined && definition.sdk !== sdkVersion) {
    throw new Error(`Plugin ${row.id} requires SDK ${definition.sdk}; this runtime provides ${sdkVersion}.`);
  }
  const plugin = definition.sdk === sdkVersion ? definition as Plugin : undefined;
  const requires = Object.keys(Inject.resolve(component.inject));
  const provided = component.provide;
  const config = row.config === undefined ? {} : row.config;
  const manifest: PluginManifest = {
    id: row.id, sdk: sdkVersion, requires, provides: plugin?.provides ?? (typeof provided === 'string' ? [provided] : provided),
    defaultProvider: plugin?.defaultProvider, defaultComponentProvider: plugin?.defaultComponentProvider,
    configSchema: plugin?.configSchema, routes: plugin?.routes, webComponents: plugin?.webComponents,
    operations: plugin?.operations?.ids,
    commands: plugin?.commands?.ids, commandRequires: plugin?.commandRequires, migrations: plugin?.migrations,
    appendedMigrations: plugin?.appendedMigrations,
    prepare: Boolean(plugin?.prepare), prepareRequires: plugin?.prepareRequires, inputs: plugin?.inputs,
    catalogs: plugin?.catalogs, catalogFragments: plugin?.catalogFragments, catalogScoped: plugin?.catalogScoped, transport: plugin?.transport ? true : undefined,
    requestContext: plugin?.requestContext ? true : undefined, readiness: plugin?.readiness ? true : undefined,
    native: plugin?.native,
  };
  if (manifest.defaultProvider && !manifest.provides?.length) throw new Error(`Default provider ${row.id} must declare a service.`);
  if (manifest.defaultComponentProvider && !Object.keys(manifest.webComponents ?? {}).length) {
    throw new Error(`Default Web component provider ${row.id} must declare a component.`);
  }
  if (plugin?.configSchema !== undefined) {
    const validate = ajv.compile(plugin.configSchema);
    if (!validate(config)) throw new Error(`Invalid config for ${row.id}: ${ajv.errorsText(validate.errors)}`);
  } else if (plugin && row.config !== undefined) {
    throw new Error(`Plugin ${row.id} declares no config schema.`);
  }
  return { manifest, boundary, location: dirname(entry), entry, config, plugin, version, name: row.name };
}

function selectOwner(owners: string[], slot: string, replace: Record<string, string>, used: Set<string>) {
  const winner = Object.hasOwn(replace, slot) ? replace[slot] : undefined;
  if (winner) used.add(slot);
  if ((!winner && owners.length > 1) || (winner && !owners.includes(winner)) || new Set(owners).size !== owners.length) {
    throw new Error(`Select one provider for ${slot} (${owners.join(', ')}).`);
  }
  return winner ?? owners[0];
}

function select(plugins: ResolvedPlugin[], kind: string, keys: (manifest: PluginManifest) => string[],
  replace: Record<string, string>, used: Set<string>) {
  const candidates = new Map<string, string[]>();
  for (const { manifest } of plugins) {
    for (const key of keys(manifest)) candidates.set(key, [...candidates.get(key) ?? [], manifest.id]);
  }
  const defaults = new Set(plugins.filter(({ manifest }) =>
    (kind === 'service' && manifest.defaultProvider) || (kind === 'component' && manifest.defaultComponentProvider))
    .map(({ manifest }) => manifest.id));
  return new Map([...candidates].map(([key, owners]) => {
    const slot = `${kind}:${key}`;
    const regular = owners.filter(owner => !defaults.has(owner));
    return [key, selectOwner(Object.hasOwn(replace, slot) || !regular.length ? owners : regular, slot, replace, used)!];
  }));
}

function providesSelectedServices({ manifest }: ResolvedPlugin, services: Map<string, string>) {
  const provided = manifest.provides ?? [];
  const selected = provided.filter(service => services.get(service) === manifest.id);
  if (selected.length && selected.length < provided.length) throw new Error(`Replace all services from ${manifest.id} together.`);
  return !provided.length || selected.length > 0;
}

function orderPlugins(active: ResolvedPlugin[], services: Map<string, string>, required: string[]) {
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

export function readProductContracts(catalogs: ProductCatalogs, fragments: Partial<ProductCatalogs>[] = []) {
  const files: Record<ContractFile, string> = {
    'sitemap.yaml': catalogs.sitemap, 'openapi.yaml': catalogs.openapi, 'mcp.yaml': catalogs.mcp,
  };
  const kind = { 'sitemap.yaml': 'sitemap', 'openapi.yaml': 'openapi', 'mcp.yaml': 'mcp' } as const;
  const read = (file: string) => parse(readFileSync(file, 'utf8')) as unknown;
  return assembleProductContracts(
    filename => read(files[filename]),
    filename => fragments.flatMap(fragment => {
      const file = fragment[kind[filename]];
      return file ? [read(file)] : [];
    }),
  );
}

export async function resolveProfile(filename: string, profile = readProfile(filename)): Promise<PluginPlan> {
  filename = realpathSync(filename);
  const root = profileRoot(filename);
  const name = basename(dirname(filename));
  const built = fileURLToPath(new URL(`profiles/${name}/cordis.yml`, installedRoot));
  // The standalone checkout keeps its reviewed profile in source; its modules run from the SDK build.
  const sdkOutput = resolve(root, 'packages/sdk/dist');
  const boundary = fileURLToPath(installedRoot);
  const compiled = sdkOutput === resolve(boundary) && existsSync(built);
  const { layers, entries } = composeProfile({ profile, boundary: compiled ? boundary : root, file: compiled ? built : filename });
  const imports: [string, string][] = [];
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const result = next(specifier, context);
    if (context.parentURL?.startsWith('file:') && result.url.startsWith('file:')) {
      imports.push([fileURLToPath(context.parentURL), fileURLToPath(result.url)]);
    }
    return result;
  } });
  let plugins: ResolvedPlugin[];
  try {
    // These imports read definitions. Cordis activation only happens in the runtime.
    plugins = await Promise.all(entries.map(resolvePlugin));
  } finally {
    hooks.deregister();
  }
  const used = new Set<string>();
  const replacements = Object.assign({}, ...layers.map(layer => layer.profile.replace ?? {}));
  const services = select(plugins, 'service', manifest => manifest.provides ?? [], replacements, used);
  for (const service of runtimeServices) {
    if (services.has(service)) throw new Error(`TreeSeed owns the runtime service ${service}.`);
    services.set(service, '');
  }

  const providers = plugins.filter(plugin => providesSelectedServices(plugin, services));
  const catalogOwner = selectOwner(providers.filter(({ manifest }) => manifest.catalogs).map(({ manifest }) => manifest.id),
    'catalog:product', replacements, used);
  const catalogPlugin = providers.find(({ manifest }) => manifest.id === catalogOwner);
  const catalogs = catalogPlugin && resolveCatalogFiles(root, catalogPlugin, catalogPlugin.manifest.catalogs!);
  const fragments = providers.flatMap(plugin => {
    const files = plugin.manifest.catalogFragments;
    return files ? [resolveCatalogFiles(root, plugin, files)] : [];
  });
  if (fragments.length && !catalogs) throw new Error('Catalog fragments require a base product catalog.');
  const contracts = catalogs && readProductContracts(catalogs, fragments);
  const transportOwner = selectOwner(providers.filter(({ manifest }) => manifest.transport).map(({ manifest }) => manifest.id),
    'transport:application', replacements, used);
  if (catalogs && !transportOwner) throw new Error('A product catalog requires a transport policy.');

  function inCatalog(manifest: PluginManifest, kind: 'route' | 'operation', id: string) {
    if (!manifest.catalogScoped || !contracts) return true;
    return kind === 'route' ? Object.hasOwn(contracts.routes, id) : contracts.operations.has(id);
  }
  const operations = [...select(providers, 'operation', manifest => (manifest.operations ?? [])
    .filter(id => inCatalog(manifest, 'operation', id)), replacements, used)]
    .map(([id, owner]) => ({ id, owner, replace: Object.hasOwn(replacements, `operation:${id}`) }));
  const operationIds = new Set(operations.map(({ id }) => id));
  const routesFor = (manifest: PluginManifest) => (manifest.routes ?? [])
    .filter(route => (inCatalog(manifest, 'route', route.id) || (route.id === 'not-found' && route.pattern === '/404'))
      && (!route.forOperation || operationIds.has(route.forOperation)));
  const preferredRoutes = new Set(plugins.flatMap(({ manifest }) =>
    routesFor(manifest).filter(route => !route.fallback).map(route => route.id)));
  const owners = select(plugins, 'route', manifest => routesFor(manifest)
    .filter(route => !route.fallback || !preferredRoutes.has(route.id) || Object.hasOwn(replacements, `route:${route.id}`))
    .map(route => route.id), replacements, used);
  const natives = providers.flatMap(({ manifest }) => (manifest.native ?? [])
    .filter(route => !route.forPage || owners.get(route.forPage) === manifest.id)
    .filter(route => !route.forOperation || operationIds.has(route.forOperation))
    .map(route => ({ owner: manifest.id, route })));
  const running = new Set([catalogOwner, transportOwner, ...owners.values(),
    ...operations.map(({ owner }) => owner), ...natives.map(({ owner }) => owner)]);
  const required = layers.flatMap(layer => layer.profile.required ?? []);
  const selected = new Map(providers.map(plugin => [plugin.manifest.id, plugin]));
  const active = new Set<string>();
  function activate(id: string | undefined) {
    const plugin = id && selected.get(id);
    if (!plugin || active.has(plugin.manifest.id)) return;
    const { manifest } = plugin;
    active.add(manifest.id);
    const dependencies = [...(manifest.requires ?? []), ...(manifest.prepareRequires ?? []),
      ...Object.values(manifest.commandRequires ?? {}).flat()];
    for (const service of dependencies) activate(services.get(service));
  }
  for (const service of required) activate(services.get(service));
  for (const { manifest } of providers) {
    if (!manifest.catalogScoped || running.has(manifest.id) || manifest.commands?.length ||
        manifest.catalogFragments || manifest.webComponents ||
        ((manifest.migrations?.length || manifest.appendedMigrations?.length) && !manifest.provides?.length)) activate(manifest.id);
  }
  const ordered = orderPlugins(providers.filter(({ manifest }) => active.has(manifest.id)), services, required);
  const componentOwners = select(ordered, 'component', manifest => Object.keys(manifest.webComponents ?? {}), replacements, used);
  for (const key of Object.keys(replacements)) {
    if (!used.has(key)) throw new Error(`Unknown replacement: ${key}.`);
  }
  const routes = plugins.flatMap(({ manifest, boundary, location }) => routesFor(manifest)
    .filter(route => owners.get(route.id) === manifest.id)
    .map(route => {
      const pattern = route.pattern ?? contracts?.routes[route.id]?.path.replace(/\{([^}]+)\}/g, '[$1]');
      if (!pattern) throw new Error(`TreeSeed route ${route.id} needs a path in the product sitemap.`);
      return { ...route, pattern, entrypoint: webEntry(root, boundary, location, route.entrypoint) };
    }));
  const webComponents = new Map<string, string>();
  for (const { manifest, boundary, location } of ordered) {
    for (const [id, entry] of Object.entries(manifest.webComponents ?? {})) {
      if (!/^[a-z][a-zA-Z0-9]*$/.test(id)) throw new Error(`Invalid Web component: ${id}.`);
      if (componentOwners.get(id) === manifest.id) webComponents.set(id, webEntry(root, boundary, location, entry));
    }
  }
  for (const route of routes) {
    for (const id of route.components ?? []) {
      if (!webComponents.has(id)) throw new Error(`Route ${route.id} requires Web component ${id}.`);
    }
  }
  const commands = ordered.flatMap(({ manifest }) => (manifest.commands ?? []).map(id => {
    if (!/^[a-z][a-z0-9-]*(?: [a-z][a-z0-9-]*)*$/.test(id) || isBuiltInCommand(id.split(' '))) throw new Error(`Invalid TreeSeed command: ${id}.`);
    const requires = manifest.commandRequires?.[id] ?? manifest.requires ?? [];
    for (const service of requires) {
      if (!services.has(service)) throw new Error(`Command ${id} requires missing service ${service}.`);
    }
    return { id, owner: manifest.id, requires };
  }));
  if (new Set(commands.map(command => command.id)).size !== commands.length) throw new Error('Duplicate plugin command.');
  // Preserve the original declaration order, including migrations from derived profiles.
  const migrationProviders = plugins.filter(({ manifest }) => !manifest.catalogScoped || active.has(manifest.id));
  const resolveMigrations = (field: 'migrations' | 'appendedMigrations') =>
    migrationProviders.flatMap(({ manifest, boundary, location }) => (manifest[field] ?? []).map(path => {
      const name = path.split('/').at(-1)!;
      if (!/^\d{3}_[a-z_]+\.sql$/.test(name)) throw new Error(`Invalid migration name: ${name}.`);
      const filename = inside(boundary, location, path);
      return { name, id: `${manifest.id}/${name}`, filename, checksum: fileHash(filename) };
    }));
  const migrations = [...resolveMigrations('migrations'), ...resolveMigrations('appendedMigrations').sort(
    (left, right) => left.name.localeCompare(right.name, 'en') || left.id.localeCompare(right.id, 'en'),
  )].map(({ id, filename, checksum }) => ({ id, filename, checksum }));
  if (new Set(migrations.map(item => item.id)).size !== migrations.length) throw new Error('Duplicate migration ID.');
  if (contracts) {
    const nativeRoutes = natives.map(({ route }) => route);
    if (new Set(nativeRoutes.map(item => item.id)).size !== nativeRoutes.length ||
        new Set(nativeRoutes.map(item => `${item.method} ${item.path.replace(/\{[^}]+\}/g, '{}')}`)).size !== nativeRoutes.length) {
      throw new Error('Duplicate native request handler.');
    }
    for (const route of routes) {
      const approved = contracts.routes[route.id]?.path.replace(/\{([^}]+)\}/g, '[$1]');
      if (approved !== route.pattern && !(route.id === 'not-found' && route.pattern === '/404')) {
        throw new Error(`TreeSeed route ${route.id} differs from the product sitemap.`);
      }
    }
    for (const [id, route] of Object.entries(contracts.routes)) {
      if (!routes.some(item => item.id === id) && !nativeRoutes.some(item => item.id === id && item.path === route.path)) {
        throw new Error(`Missing route contribution: ${id}.`);
      }
    }
    for (const item of nativeRoutes) {
      if (item.fallthrough && item.method !== 'GET') throw new Error(`Only native GET handlers can fall through to an Astro page: ${item.id}.`);
      const page = item.path.replace(/\{([^}]+)\}/g, '[$1]');
      if (item.method === 'GET' && routes.some(route => route.pattern === page) && !item.fallthrough) {
        throw new Error(`Native handler ${item.id} must declare page fallthrough.`);
      }
    }
    if (operationIds.size !== contracts.operations.size || [...contracts.operations.keys()].some(id => !operationIds.has(id))) {
      throw new Error('Declared operations differ from the product catalog.');
    }
  }
  const patterns = routes.map(route => route.pattern.replace(/\[[^\]]+\]/g, part => part.startsWith('[...') ? '[...]' : '[]'));
  if (new Set(patterns).size !== patterns.length) throw new Error('Duplicate browser route pattern.');
  const lockedInputs = ordered.map(({ manifest, boundary, location, entry }) => ({
    boundary, entry, files: (manifest.inputs ?? []).flatMap(path => productionInputs(inside(boundary, location, path))),
  }));
  const localInputs = new Set(lockedInputs.filter(input => input.boundary === root)
    .flatMap(({ entry, files }) => [entry, ...files]));
  for (const [from, to] of imports) {
    if (localInputs.has(from) && !localInputs.has(to) &&
        !to.startsWith(resolve(root, 'node_modules') + sep) && !to.startsWith(boundary)) {
      throw new Error(`Undeclared TreeSeed production input: ${to} (imported by ${from}).`);
    }
  }
  const productionFiles = new Set([...lockedInputs.flatMap(({ entry, files }) => [entry, ...files]),
    ...routes.map(route => route.entrypoint), ...webComponents.values()]);
  const extensionFiles = new Set(lockedInputs.filter(({ boundary }) => boundary === root)
    .flatMap(({ entry, files }) => [entry, ...files]));
  const npmLock = resolve(root, 'package-lock.json');
  const digest = createHash('sha256').update(JSON.stringify({
    name, profiles: layers.map(({ profile, version }) => ({ profile, version })),
    sdkRelease: (JSON.parse(readFileSync(new URL('packages/sdk/package.json', installedRoot), 'utf8')) as { version: string }).version,
    ...(migrations.length && { migrations: migrations.map(({ id, checksum }) => ({ id, checksum })) }),
    ...(catalogs && { catalogs: Object.values(catalogs).map(fileHash) }),
    ...(fragments.length && { catalogFragments: fragments.map(fragment => Object.fromEntries(
      Object.entries(fragment).map(([kind, file]) => [kind, fileHash(file)]),
    )) }),
    inputs: lockedInputs.map(({ boundary, files }) => files.map(file => [relative(boundary, file), fileHash(file)])),
    plugins: plugins.map(({ manifest, entry, name, version }) => ({ manifest, name, version, entryHash: fileHash(entry) })),
    routeHashes: routes.map(route => fileHash(route.entrypoint)),
    ...(webComponents.size && { componentHashes: [...webComponents].map(([id, file]) => [id, fileHash(file)]) }),
    npmLock: existsSync(npmLock) ? readFileSync(npmLock, 'utf8') : null,
  })).digest('hex');
  const webDirectory = catalogs || routes.length ? pathToFileURL(resolve(root, 'dist/client') + sep) : undefined;
  return { name, root, plugins: ordered, routes, webComponents, operations, commands, migrations, digest, webDirectory, catalogs, catalogFragments: fragments, transportOwner, native: natives, productionFiles, extensionFiles };
}

function resolveCatalogFiles<T extends Partial<ProductCatalogs>>(root: string, { boundary, location }: ResolvedPlugin, catalogs: T): T {
  return Object.fromEntries(Object.entries(catalogs).map(([kind, specifier]) => [
    kind, specifier.startsWith('.') ? inside(boundary, location, specifier) : installed(root, specifier).file,
  ])) as T;
}

function webEntry(root: string, boundary: string, location: string, entry: string) {
  const file = entry.startsWith('.') ? inside(boundary, location, entry) : installed(root, entry).file;
  if (!file.endsWith('.astro')) throw new Error(`Web contributions must point to Astro files: ${entry}.`);
  return file;
}

export function lockPath(filename: string) {
  return resolve(dirname(filename), 'cordis.lock.yml');
}

export function describeProfile(plan: PluginPlan) {
  return { digest: plan.digest, name: plan.name, plugins: plan.plugins.map(({ manifest }) => manifest.id),
    routes: plan.routes.map(({ id, pattern }) => ({ id, pattern })),
    ...(plan.operations.length ? { operations: plan.operations } : {}),
    ...(plan.commands.length ? { commands: plan.commands } : {}),
    ...(plan.migrations.length ? { migrations: plan.migrations.map(({ id, checksum }) => ({ id, checksum })) } : {}) };
}

export function profileLock(plan: PluginPlan) {
  return { version: 1, ...describeProfile(plan) };
}

export function checkProfileLock(filename: string, plan: PluginPlan) {
  if (JSON.stringify(readYaml(lockPath(filename))) !== JSON.stringify(profileLock(plan))) {
    throw new Error('TreeSeed profile lock differs from the resolved profile. Run trsd plugin build and review the change.');
  }
}

export async function resolveLockedProfile(filename: string): Promise<PluginPlan> {
  const plan = await resolveProfile(filename);
  if (!existsSync(lockPath(filename))) throw new Error('Run trsd plugin build to create a deployable TreeSeed profile lock.');
  checkProfileLock(filename, plan);
  return plan;
}

export function checkWebProfile(directory: URL, plan: PluginPlan) {
  const built = JSON.parse(readFileSync(new URL('treeseed-profile.json', directory), 'utf8')) as { digest?: string };
  if (built.digest !== plan.digest) throw new Error('The web build does not match the locked TreeSeed profile.');
}
