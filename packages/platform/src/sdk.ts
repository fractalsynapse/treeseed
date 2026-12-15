import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AnySchema } from 'ajv';
import type { Context } from 'cordis';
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
};

export type Plugin = {
  mount(context: Context, config: unknown): void | Promise<void>;
  operations?(context: Context, config: unknown): Readonly<Record<string, OperationHandler<never>>>;
};

export type SelectedOperation = { id: string; replace: boolean; handle: OperationHandler<never> };
export type Application = {
  host: string;
  port: number;
  configureOperations?(operations: readonly SelectedOperation[]): void;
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
