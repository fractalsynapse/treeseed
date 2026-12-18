import { AsyncLocalStorage } from 'node:async_hooks';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getRequestListener } from '@hono/node-server';
import type { ApplicationContributions } from '../../sdk/src/sdk.ts';
import type { ApiGateway } from '../../../apps/api/src/gateway.ts';
import type { McpGateway } from '../../../apps/mcp/src/gateway.ts';
import type { WebGateway } from '../../../apps/web/src/server.ts';
import { createOperationRegistry } from './operations.ts';
import { readProductContracts, type PluginPlan } from './profile.ts';

type Fetch = (request: Request) => Response | Promise<Response>;
type BrowserDispatch = { fetch: Fetch; invoke(operation: string, request: Request, params: Record<string, string | undefined>): Promise<Response> };
const browserDispatch = new AsyncLocalStorage<BrowserDispatch>();

export function invokeMountedBrowserOperation(operation: string, request: Request, params: Record<string, string | undefined>) {
  const dispatch = browserDispatch.getStore();
  if (!dispatch) throw new Error('A mounted TreeSeed request is required.');
  return dispatch.invoke(operation, request, params);
}

export function fetchMountedOperation(request: Request, path: string) {
  const dispatch = browserDispatch.getStore();
  if (!dispatch) throw new Error('A mounted TreeSeed request is required.');
  return dispatch.fetch(new Request(new URL(path, new URL(request.url).origin), {
    headers: { Cookie: request.headers.get('cookie') ?? '' }, signal: request.signal,
  }));
}

function pathParameters(pattern: string, pathname: string) {
  const expected = pattern.split('/');
  const current = pathname.split('/');
  if (expected.length !== current.length) return;
  const params: Record<string, string> = {};
  for (const [index, part] of expected.entries()) {
    const value = current[index]!;
    if (!part.startsWith('{') || !part.endsWith('}')) {
      if (part !== value) return;
    } else {
      if (!value) return;
      params[part.slice(1, -1)] = decodeURIComponent(value);
    }
  }
  return params;
}

export type Application = {
  host: string;
  port: number;
  configure(contributions: ApplicationContributions): void | Promise<void>;
  handle(request: IncomingMessage, response: ServerResponse): void | Promise<void>;
};

declare module 'cordis' {
  interface Context {
    treeseedApplication: Application;
  }
}

export function createApplication(plan: PluginPlan, gateways: { web: WebGateway; api: ApiGateway; mcp: McpGateway }): Application {
  let host: string;
  let port: number;
  let handle: Application['handle'];
  return {
    get host() { return host; },
    get port() { return port; },
    async configure({ operations, transport, requestContexts, readiness, native }: ApplicationContributions) {
      if (!plan.catalogs || !transport) throw new Error('Serving requires a product catalog and transport policy.');
      const contracts = readProductContracts(plan.catalogs, plan.catalogFragments);
      if (transport.mcp.path !== contracts.mcpPath) throw new Error('The MCP gateway differs from the product catalog.');
      const registry = createOperationRegistry(contracts, transport.operations);
      registry.applyContributions(operations);
      const http = gateways.api(registry, transport.http);
      const browser = {
        fetch: http,
        async invoke(operation: string, request: Request, params: Record<string, string | undefined>) {
          const { result } = await registry.invoke(operation, {
            path: Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined)),
            query: {}, header: {}, browserRequest: request,
          }, null, 'api');
          if (!(result instanceof Response)) throw new Error('A browser action must return a response.');
          return result;
        },
      };
      const mcp = gateways.mcp(registry, transport.mcp);
      if (!plan.webDirectory) throw new Error('Build the selected TreeSeed web profile.');
      const render = await gateways.web(plan.webDirectory);
      const { origin, protectedResource } = transport;
      const prefix = transport.http.mount ?? transport.http.prefix;
      const resourcePath = protectedResource?.path;
      const nativeRoutes = native.sort((a, b) =>
        Number(a.route.path.includes('{')) - Number(b.route.path.includes('{')));
      const mounted = new Set(['/readyz', transport.mcp.path, resourcePath]);
      for (const { route } of nativeRoutes) {
        if (mounted.has(route.path) || route.path === prefix || route.path.startsWith(prefix + '/')) {
          throw new Error(`Native route ${route.id} collides with a TreeSeed gateway.`);
        }
      }
      const dispatch = getRequestListener(async request => {
        const path = new URL(request.url).pathname;
        if (path === '/readyz') {
          try {
            for (const check of readiness) await check();
            return Response.json({ status: 'ready' });
          } catch {
            return Response.json({ status: 'unavailable' }, { status: 503 });
          }
        }
        if (path === transport.mcp.path) return mcp(request);
        if (protectedResource && path === resourcePath) {
          if (request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET' } });
          return Response.json({
            resource: new URL(transport.mcp.path, origin).href,
            authorization_servers: [protectedResource.issuer.href],
            bearer_methods_supported: ['header'],
          });
        }
        if (path === prefix || path.startsWith(prefix + '/')) return http(request);
        return new Response(null, { status: 404 });
      }, { overrideGlobalObjects: false });

      const nativeDispatch = getRequestListener(async request => {
        const path = new URL(request.url).pathname;
        for (const { route, handle: nativeHandle } of nativeRoutes) {
          if (route.method !== request.method) continue;
          const parameters = pathParameters(route.path, path);
          if (!parameters) continue;
          const response = await nativeHandle(request, parameters);
          if (response) return response;
        }
        throw new Error('A native route declared without page fallthrough must return a response.');
      }, { overrideGlobalObjects: false });

      const renderBrowser = render({
        origin,
        async locals(request) {
          const result = {};
          for (const context of requestContexts) {
            const contribution = await context(request);
            if (contribution instanceof Response) return contribution;
            Object.assign(result, contribution);
          }
          return result;
        },
      });
      host = transport.host;
      port = transport.port;
      handle = (request, response) => {
        const path = new URL(request.url ?? '/', origin).pathname;
        if (mounted.has(path) || path === prefix || path.startsWith(prefix + '/')) return dispatch(request, response);
        const matching = nativeRoutes.flatMap(({ route, handle }) => {
          const params = route.method === request.method ? pathParameters(route.path, path) : undefined;
          return params ? [{ route, handle, params }] : [];
        });
        if (matching.some(({ route }) => !route.fallthrough)) return browserDispatch.run(browser, () => nativeDispatch(request, response));
        return browserDispatch.run(browser, async () => {
          for (const { handle: nativeHandle, params } of matching) {
            const result = await nativeHandle(new Request(new URL(request.url ?? '/', origin), {
              method: request.method, headers: new Headers(request.headers as Record<string, string>),
            }), params);
            if (result) {
              const headers: Record<string, string | string[]> = Object.fromEntries(result.headers);
              if (result.headers.has('set-cookie')) headers['set-cookie'] = result.headers.getSetCookie();
              response.writeHead(result.status, headers);
              response.end(Buffer.from(await result.arrayBuffer()));
              return;
            }
          }
          return renderBrowser(request, response);
        });
      };
    },
    handle(request, response) { return handle(request, response); },
  };
}
