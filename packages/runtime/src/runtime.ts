import { createServer } from 'node:http';
import { once } from 'node:events';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Context } from 'cordis';
import { checkProductionInput, checkWebProfile, type PluginPlan } from './profile.ts';
import type { ApplicationContributions, Plugin, PluginCommand } from '../../sdk/src/sdk.ts';
import { prepareMigrationFiles } from './migrations.ts';
import type {} from './database.ts';
import type {} from './application.ts';

declare module 'cordis' {
  interface Context {
    treeseedProfile: PluginPlan;
    treeseedCommands: ReadonlyMap<string, PluginCommand>;
    treeseedMode: 'serve' | 'command' | 'migrate';
  }
}

async function readPlugin(entry: string): Promise<Plugin> {
  const { default: plugin } = await import(pathToFileURL(entry).href) as { default?: Plugin };
  if (typeof plugin?.mount !== 'function') throw new Error('Expected a default TreeSeed plugin export.');
  return plugin;
}

export async function usePlugin<T>(
  context: Context,
  component: { inject?: string[]; apply(context: Context, config: T): void | Promise<void> },
  config: T,
) {
  for (const service of component.inject ?? []) {
    if (context.get(service) === undefined) throw new Error(`Missing required TreeSeed service: ${service}.`);
  }
  const fiber = context.use(component, config);
  await fiber;
}

function providersFor(plan: PluginPlan, requirements: readonly string[]) {
  const selected = new Set<string>();
  function add(service: string) {
    const provider = plan.plugins.find(({ manifest }) => manifest.provides?.includes(service));
    if (!provider) throw new Error(`Missing required TreeSeed service: ${service}.`);
    if (selected.has(provider.manifest.id)) return;
    selected.add(provider.manifest.id);
    for (const dependency of provider.manifest.requires ?? []) add(dependency);
  }
  requirements.forEach(add);
  return plan.plugins.filter(({ manifest }) => selected.has(manifest.id));
}

export async function mountProfile(plan: PluginPlan, mode: 'serve' | 'command' | 'migrate' = 'serve', requirements: string[] = []) {
  const root = new Context();
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const result = next(specifier, context);
    if (context.parentURL?.startsWith('file:') && result.url.startsWith('file:') &&
        plan.extensionFiles.has(fileURLToPath(context.parentURL))) {
      checkProductionInput(plan, fileURLToPath(result.url));
    }
    return result;
  } });
  root.effect(() => () => hooks.deregister());
  root.provide('treeseedProfile', plan);
  root.provide('treeseedMode', mode);
  const commands = new Map<string, PluginCommand>();
  root.provide('treeseedCommands', commands);
  const contributions: ApplicationContributions = { operations: [], requestContexts: [], readiness: [], native: [] };
  try {
    for (const { manifest, entry, config } of mode === 'serve' ? plan.plugins : providersFor(plan, requirements)) {
      try {
        const plugin = await readPlugin(entry);
        await usePlugin(root, { inject: manifest.requires, async apply(ctx, options) {
          await plugin.mount(ctx, options);
          if (mode !== 'serve') return;
          const exported = plugin.operations?.(ctx, options) ?? {};
          const declared = manifest.operations ?? [];
          if (Object.keys(exported).length !== declared.length ||
              declared.some(id => !Object.hasOwn(exported, id) || typeof exported[id] !== 'function')) {
            throw new Error('Exported operations differ from the manifest.');
          }
          const handlers = plugin.commands?.(ctx, options) ?? {};
          const declaredCommands = manifest.commands ?? [];
          if (Object.keys(handlers).length !== declaredCommands.length ||
              declaredCommands.some(id => !Object.hasOwn(handlers, id) || typeof handlers[id] !== 'function')) {
            throw new Error('Exported commands differ from the manifest.');
          }
          for (const id of declaredCommands) commands.set(id, handlers[id]!);
          for (const { id, replace } of plan.operations.filter(item => item.owner === manifest.id)) {
            contributions.operations.push({ id, replace, handle: exported[id]! });
          }
          if (Boolean(manifest.transport) !== Boolean(plugin.transport) ||
              Boolean(manifest.requestContext) !== Boolean(plugin.requestContext) ||
              Boolean(manifest.readiness) !== Boolean(plugin.readiness)) {
            throw new Error('Application contributions differ from the manifest.');
          }
          if (plugin.transport) contributions.transport = plugin.transport(ctx, options);
          if (plugin.requestContext) contributions.requestContexts.push(plugin.requestContext(ctx, options));
          if (plugin.readiness) contributions.readiness.push(plugin.readiness(ctx, options));
          const native = plugin.native?.(ctx, options) ?? {};
          if (Object.keys(native).length !== (manifest.native?.length ?? 0) ||
              manifest.native?.some(({ id }) => !Object.hasOwn(native, id) || typeof native[id] !== 'function')) {
            throw new Error('Exported native handlers differ from the manifest.');
          }
          for (const route of manifest.native ?? []) contributions.native.push({ route, handle: native[route.id]! });
        } }, config);
        for (const service of manifest.provides ?? []) {
          if (root.get(service) === undefined) throw new Error(`Declared service ${service} was not provided.`);
        }
      } catch (cause) {
        throw new Error(`TreeSeed plugin ${manifest.id} failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
      }
    }
    if (mode === 'serve') {
      const application = root.get('treeseedApplication');
      if (application) await application.configure(contributions);
      else if (contributions.operations.length || plan.catalogs) throw new Error('The profile does not provide treeseedApplication.');
    }
    return root;
  } catch (cause) {
    await root.fiber.dispose();
    throw cause;
  }
}

export async function runPluginCommand(plan: PluginPlan, name: string, args: readonly string[]) {
  const command = plan.commands.find(command => command.id === name);
  if (!command) throw new Error(`Unknown TreeSeed command: ${name}.`);
  const owner = plan.plugins.find(({ manifest }) => manifest.id === command.owner)!;
  const root = await mountProfile(plan, 'command', command.requires);
  try {
    const plugin = await readPlugin(owner.entry);
    await usePlugin(root, { inject: command.requires, async apply(ctx) {
      const handler = plugin.commands?.(ctx, owner.config)?.[name];
      if (!handler) throw new Error(`Plugin ${command.owner} did not export ${name}.`);
      await handler(args);
    } }, undefined);
  } finally {
    await root.fiber.dispose();
  }
}

export async function migrateProfile(plan: PluginPlan) {
  if (!plan.migrations.length) throw new Error('The TreeSeed profile has no migrations.');
  const contributors = plan.plugins.filter(({ manifest }) => manifest.prepare);
  const root = await mountProfile(plan, 'migrate', ['publishingDatabase', ...contributors.flatMap(({ manifest }) => manifest.prepareRequires ?? [])]);
  try {
    await prepareMigrationFiles(root.publishingDatabase, plan.migrations, async transaction => {
      for (const { entry, config, manifest } of contributors) {
        const plugin = await readPlugin(entry);
        if (!plugin.prepare) throw new Error(`Plugin ${manifest.id} does not export its installation hook.`);
        await plugin.prepare(transaction, root, config);
      }
    });
  } finally {
    await root.fiber.dispose();
  }
}

export async function serveProfile(plan: PluginPlan) {
  if (plan.webDirectory) checkWebProfile(plan.webDirectory, plan);
  if (plan.migrations.length) await migrateProfile(plan);
  const root = await mountProfile(plan);
  try {
    const application = root.get('treeseedApplication');
    if (!application) throw new Error('The profile does not provide treeseedApplication.');
    const server = createServer((request, response) => {
      void Promise.resolve().then(() => application.handle(request, response)).catch(error => {
        console.error('Request failed', error);
        if (response.headersSent) response.destroy();
        else response.writeHead(503, { 'Cache-Control': 'no-store' }).end('The service is unavailable.');
      });
    });
    const stop = () => server.close();
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
    try {
      server.listen(application.port, application.host);
      await once(server, 'listening');
      const address = server.address();
      console.log(`${plan.name} is ready on ${typeof address === 'object' ? address?.port : address}.`);
      await once(server, 'close');
    } finally {
      process.removeListener('SIGTERM', stop);
      process.removeListener('SIGINT', stop);
    }
  } finally {
    await root.fiber.dispose();
  }
}
