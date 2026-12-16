import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { getRequestListener } from '@hono/node-server';
import type { Context } from 'cordis';
import sirv from 'sirv';
import type { PluginPlan } from '../profile.ts';
import type { Application, SelectedOperation } from '../sdk.ts';
import { createHttpGateway, type HttpPolicy, type OperationRegistry } from './transport.ts';
import { createMcpGateway, type McpPolicy } from './mcp.ts';

type FetchHandler = (request: Request) => Response | Promise<Response>;
type MountOptions = { exact?: boolean; matches?: (url: URL) => boolean };
type NodeHandler = Application['handle'];

export function requireServices(context: Context, dependencies: readonly string[]) {
  for (const dependency of dependencies) {
    if (context.get(dependency) === undefined) throw new Error(`Required gateway service ${dependency} is missing.`);
  }
}

export function createMounts() {
  const routes = new Map<string, { handler: FetchHandler; options: MountOptions }>();
  return {
    register(path: string, handler: FetchHandler, options: MountOptions = {}) {
      if (routes.has(path)) throw new Error(`Gateway mount already registered at ${path}.`);
      routes.set(path, { handler, options });
      return () => { routes.delete(path); };
    },
    match(location: string | URL) {
      const url = typeof location === 'string' ? new URL(location, 'http://127.0.0.1') : location;
      const { pathname } = url;
      let match = pathname;
      for (;;) {
        const route = routes.get(match);
        if (route && (!route.options.exact || match === pathname) && (!route.options.matches || route.options.matches(url))) return route.handler;
        const boundary = match.lastIndexOf('/');
        if (boundary <= 0) return undefined;
        match = match.slice(0, boundary);
      }
    },
  };
}

export type GatewayMounts = ReturnType<typeof createMounts>;

export type ProductApplication = {
  origin: URL;
  host: string;
  port: number;
  configureOperations(operations: readonly SelectedOperation[]): void;
  locals(path: string): Promise<object | Response>;
};

declare module 'cordis' {
  interface Context {
    treeseedMounts: GatewayMounts;
    treeseedProduct: ProductApplication;
  }
}

type ProductTransports<Actor> = {
  operations: OperationRegistry<Actor>;
  http: HttpPolicy<Actor> & { prefix: string };
  mcp: McpPolicy<Actor> & { path: string };
  protectedResource?: { path: string; issuer: URL };
};

export function defineProduct<Actor>(
  context: Context, settings: Omit<ProductApplication, 'configureOperations'>, transports: ProductTransports<Actor>,
): ProductApplication {
  return {
    ...settings,
    configureOperations(contributions) {
      const { operations, http, mcp, protectedResource } = transports;
      operations.applyContributions(contributions);
      context.effect(() => context.treeseedMounts.register(http.prefix, createHttpGateway(operations, http).fetch));
      context.effect(() => context.treeseedMounts.register(mcp.path, createMcpGateway(operations, mcp), { exact: true }));
      if (!protectedResource) return;
      context.effect(() => context.treeseedMounts.register(protectedResource.path, request => {
        if (request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET' } });
        return Response.json({
          resource: new URL(mcp.path, settings.origin).href,
          authorization_servers: [protectedResource.issuer.href],
          bearer_methods_supported: ['header'],
        });
      }, { exact: true }));
    },
  };
}

export async function astroRequestHandler(plan: PluginPlan) {
  if (!plan.webDirectory) throw new Error('Build the selected TreeSeed web profile.');
  const { handler }: { handler(request: IncomingMessage, response: ServerResponse, next: undefined, locals: object): Promise<void> } =
    await import(new URL('../server/entry.mjs', plan.webDirectory).href);
  const assets = sirv(fileURLToPath(plan.webDirectory));
  return (product: ProductApplication): NodeHandler => (request, response) => {
    assets(request, response, () => {
      void (async () => {
        const { pathname, search } = new URL(request.url ?? '/', product.origin);
        const context = await product.locals(pathname);
        if (context instanceof Response) {
          response.writeHead(context.status, Object.fromEntries(context.headers)).end(await context.text());
          return;
        }
        request.url = pathname + search;
        request.headers.host = product.origin.host;
        request.headers['x-forwarded-host'] = product.origin.host;
        request.headers['x-forwarded-proto'] = product.origin.protocol.slice(0, -1);
        for (const header of ['forwarded', 'x-forwarded-port', 'x-forwarded-for', ':authority']) delete request.headers[header];
        await handler(request, response, undefined, context);
      })().catch(() => {
        if (response.headersSent) return response.destroy();
        response.writeHead(503, { 'Cache-Control': 'no-store' }).end('The page is unavailable.');
      });
    });
  };
}

export function productRequestHandler(mounts: GatewayMounts, product: ProductApplication, render: NodeHandler): NodeHandler {
  const dispatch = getRequestListener(request => mounts.match(new URL(request.url))?.(request) ?? new Response(null, { status: 404 }),
    { overrideGlobalObjects: false });
  return (request, response) => mounts.match(new URL(request.url ?? '/', product.origin))
    ? dispatch(request, response) : render(request, response);
}
