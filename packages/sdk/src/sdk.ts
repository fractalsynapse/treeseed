import type { AnySchema } from 'ajv';
import type { Context } from 'cordis';
import type { PoolClient } from 'pg';
import type { HttpPolicy } from '../../../apps/api/src/gateway.ts';
import type { McpPolicy } from '../../../apps/mcp/src/gateway.ts';
import type { OperationHandler, OperationPolicy } from '../../runtime/src/operations.ts';

export const sdkVersion = 3;

export type RouteContribution = { id: string; pattern?: string; entrypoint: string; components?: string[]; forOperation?: string; fallback?: boolean };
export type ProductCatalogs = { sitemap: string; openapi: string; mcp: string };
export type NativeRoute = {
  id: string;
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  fallthrough?: boolean;
  forPage?: string;
  forOperation?: string;
};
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
  requires?: string[];
  provides?: string[];
  defaultProvider?: boolean;
  defaultComponentProvider?: boolean;
  configSchema?: AnySchema;
  routes?: RouteContribution[];
  webComponents?: Readonly<Record<string, string>>;
  operations?: string[];
  commands?: string[];
  migrations?: string[];
  appendedMigrations?: string[];
  prepare?: boolean;
  prepareRequires?: string[];
  inputs?: string[];
  catalogs?: ProductCatalogs;
  catalogFragments?: Partial<ProductCatalogs>;
  catalogScoped?: boolean;
  transport?: true;
  requestContext?: true;
  readiness?: true;
  native?: NativeRoute[];
  commandRequires?: Record<string, string[]>;
};

export type PluginCommand = (args: readonly string[]) => void | Promise<void>;
type Bindings<T> = {
  ids: string[];
  bind(context: Context, config: unknown): Readonly<Record<string, T>>;
};

type PluginResources = Pick<PluginManifest,
  'provides' | 'defaultProvider' | 'defaultComponentProvider' | 'configSchema' | 'routes' | 'webComponents' | 'migrations' | 'appendedMigrations' | 'prepareRequires' | 'inputs' | 'catalogs' | 'catalogFragments' | 'catalogScoped' | 'native' | 'commandRequires'>;

export type Plugin = PluginResources & {
  sdk: typeof sdkVersion;
  inject?: string[];
  apply(context: Context, config: unknown): void | Promise<void>;
  operations?: Bindings<OperationHandler<never>>;
  commands?: Bindings<PluginCommand>;
  prepare?(transaction: PoolClient, context: Context, config: unknown): void | Promise<void>;
  transport?(context: Context, config: unknown): TransportPolicy<never>;
  requestContext?(context: Context, config: unknown): RequestContext;
  readiness?(context: Context, config: unknown): () => Promise<void>;
  nativeHandlers?(context: Context, config: unknown): Readonly<Record<string, NativeHandler>>;
};

function bindings<Scope, Handler>(
  scope: (context: Context, config: unknown) => Scope,
  factories: Readonly<Record<string, (scope: Scope) => Handler>>,
): Bindings<Handler> {
  return {
    ids: Object.keys(factories),
    bind(context, config) {
      const instance = scope(context, config);
      return Object.fromEntries(Object.entries(factories).map(([id, factory]) => [id, factory(instance)]));
    },
  };
}

export function defineOperations<Actor>() {
  return <Scope>(scope: (context: Context, config: unknown) => Scope,
    factories: Readonly<Record<string, (scope: Scope) => OperationHandler<Actor>>>) => bindings(scope, factories);
}

export function defineCommands<Scope>(scope: (context: Context, config: unknown) => Scope,
  factories: Readonly<Record<string, (scope: Scope) => PluginCommand>>) {
  return bindings(scope, factories);
}

export type SelectedOperation = { id: string; replace: boolean; handle: OperationHandler<never> };
export type ApplicationContributions = {
  operations: SelectedOperation[];
  transport?: TransportPolicy<never>;
  requestContexts: RequestContext[];
  readiness: (() => Promise<void>)[];
  native: { route: NativeRoute; handle: NativeHandler }[];
};
export type { Application } from '../../runtime/src/application.ts';

export function definePlugin(plugin: Omit<Plugin, 'sdk' | 'apply'> & Partial<Pick<Plugin, 'apply'>>): Plugin {
  return { sdk: sdkVersion, apply() {}, ...plugin };
}

/** The application keeps a product's actor resolver and transport policies together. */
export function defineTransportPolicy<Actor>(policy: TransportPolicy<Actor>): TransportPolicy<never> {
  return policy as unknown as TransportPolicy<never>;
}
