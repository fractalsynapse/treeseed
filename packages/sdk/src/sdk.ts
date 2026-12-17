import type { AnySchema } from 'ajv';
import type { Context } from 'cordis';
import type { PoolClient } from 'pg';
import type { HttpPolicy } from '../../../apps/api/src/gateway.ts';
import type { McpPolicy } from '../../../apps/mcp/src/gateway.ts';
import type { OperationHandler, OperationPolicy } from '../../runtime/src/operations.ts';

export const sdkVersion = 2;

export type RouteContribution = { id: string; pattern: string; entrypoint: string };
export type ProductCatalogs = { sitemap: string; openapi: string; mcp: string };
export type NativeRoute = { id: string; method: 'GET' | 'POST'; path: string; fallthrough?: boolean };
export type TransportPolicy<Actor> = {
  origin: URL;
  host: string;
  port: number;
  operations: OperationPolicy<Actor>;
  http: HttpPolicy<Actor> & { prefix: string; mount?: string };
  mcp: McpPolicy<Actor> & { path: string };
  protectedResource?: { path: string; issuer: URL };
};
export type RequestContext = (request: Request) => Promise<object | Response>;
export type NativeHandler = (request: Request, params: Readonly<Record<string, string>>) => Response | undefined | Promise<Response | undefined>;
export type PluginManifest = {
  id: string;
  sdk: number;
  entry: string;
  requires?: string[];
  provides?: string[];
  configSchema?: AnySchema;
  routes?: RouteContribution[];
  operations?: string[];
  commands?: string[];
  migrations?: string[];
  prepare?: boolean;
  prepareRequires?: string[];
  inputs?: string[];
  catalogs?: ProductCatalogs;
  transport?: true;
  requestContext?: true;
  readiness?: true;
  native?: NativeRoute[];
  commandRequires?: Record<string, string[]>;
};

export type PluginCommand = (args: readonly string[]) => void | Promise<void>;
export type Plugin = {
  mount(context: Context, config: unknown): void | Promise<void>;
  operations?(context: Context, config: unknown): Readonly<Record<string, OperationHandler<never>>>;
  commands?(context: Context, config: unknown): Readonly<Record<string, PluginCommand>>;
  prepare?(transaction: PoolClient, context: Context, config: unknown): void | Promise<void>;
  transport?(context: Context, config: unknown): TransportPolicy<never>;
  requestContext?(context: Context, config: unknown): RequestContext;
  readiness?(context: Context, config: unknown): () => Promise<void>;
  native?(context: Context, config: unknown): Readonly<Record<string, NativeHandler>>;
};

export type SelectedOperation = { id: string; replace: boolean; handle: OperationHandler<never> };
export type ApplicationContributions = {
  operations: SelectedOperation[];
  transport?: TransportPolicy<never>;
  requestContexts: RequestContext[];
  readiness: (() => Promise<void>)[];
  native: { route: NativeRoute; handle: NativeHandler }[];
};
export type { Application } from '../../runtime/src/application.ts';

export function definePlugin(plugin: Plugin): Plugin {
  return plugin;
}

/** The application keeps a product's actor resolver and transport policies together. */
export function defineTransportPolicy<Actor>(policy: TransportPolicy<Actor>): TransportPolicy<never> {
  return policy as unknown as TransportPolicy<never>;
}
