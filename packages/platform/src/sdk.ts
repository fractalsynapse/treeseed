import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AnySchema } from 'ajv';
import type { Context } from 'cordis';
import type { PoolClient } from 'pg';
import type { OperationHandler } from './operations.ts';

export const sdkVersion = 1;

export type RouteContribution = { id: string; pattern: string; entrypoint: string };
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
  web?: { source: string; sitemap: string; catalogs?: string[] };
};

export type PluginCommand = (args: readonly string[]) => void | Promise<void>;
export type Plugin = {
  mount(context: Context, config: unknown): void | Promise<void>;
  operations?(context: Context, config: unknown): Readonly<Record<string, OperationHandler<never>>>;
  commands?(context: Context, config: unknown): Readonly<Record<string, PluginCommand>>;
  prepare?(transaction: PoolClient, config: unknown): void | Promise<void>;
};

export type SelectedOperation = { id: string; replace: boolean; handle: OperationHandler<never> };
export type Application = {
  host: string;
  port: number;
  configureOperations?(operations: readonly SelectedOperation[]): void | Promise<void>;
  handle(request: IncomingMessage, response: ServerResponse): void | Promise<void>;
};

declare module 'cordis' {
  interface Context {
    treeseedApplication: Application;
  }
}

export function definePlugin(plugin: Plugin): Plugin {
  return plugin;
}
