import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AnySchema } from 'ajv';
import type { Context } from 'cordis';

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
};

export type Plugin = {
  mount(context: Context, config: unknown): void | Promise<void>;
};

export type Application = {
  host: string;
  port: number;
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
