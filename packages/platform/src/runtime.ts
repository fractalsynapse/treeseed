import { createServer } from 'node:http';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { Context } from 'cordis';
import { checkWebProfile, type PluginPlan } from './profile.ts';
import type { Plugin, SelectedOperation } from './sdk.ts';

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

export async function mountProfile(plan: PluginPlan) {
  const root = new Context();
  const contributions = new Map<string, SelectedOperation>();
  try {
    for (const { manifest, entry, config } of plan.plugins) {
      try {
        const { default: plugin } = await import(pathToFileURL(entry).href) as { default?: Plugin };
        if (typeof plugin?.mount !== 'function') throw new Error('Expected a default TreeSeed plugin export.');
        await usePlugin(root, { inject: manifest.requires, async apply(ctx, options) {
          await plugin.mount(ctx, options);
          const exported = plugin.operations?.(ctx, options) ?? {};
          const declared = manifest.operations ?? [];
          if (Object.keys(exported).length !== declared.length ||
            declared.some(id => !Object.hasOwn(exported, id) || typeof exported[id] !== 'function')) {
            throw new Error('Exported operations differ from the manifest.');
          }
          for (const { id, replace } of plan.operations.filter(item => item.owner === manifest.id)) {
            contributions.set(id, { id, replace, handle: exported[id]! });
          }
        } }, config);
        for (const service of manifest.provides ?? []) {
          if (root.get(service) === undefined) throw new Error(`Declared service ${service} was not provided.`);
        }
      } catch (cause) {
        throw new Error(`TreeSeed plugin ${manifest.id} failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
      }
    }
    const application = root.get('treeseedApplication');
    if (contributions.size && !application?.configureOperations) throw new Error('The application does not accept operation contributions.');
    application?.configureOperations?.([...contributions.values()]);
    return root;
  } catch (cause) {
    await root.fiber.dispose();
    throw cause;
  }
}

export async function serveProfile(plan: PluginPlan) {
  if (plan.webDirectory) checkWebProfile(plan.webDirectory, plan);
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
