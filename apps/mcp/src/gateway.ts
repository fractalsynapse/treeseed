import { createMcpHandler, McpServer, ResourceNotFoundError, ResourceTemplate } from '@modelcontextprotocol/server';
import type { AnySchema } from 'ajv';
import { compileSchema } from '../../../packages/sdk/src/contracts.ts';
import type { OperationInput, OperationRegistry } from '../../../packages/runtime/src/operations.ts';

function standardSchema(schema: AnySchema, vendor: string) {
  if (typeof schema === 'boolean') throw new Error('An advertised MCP schema must be an object.');
  const check = compileSchema(schema);
  return { '~standard': {
    vendor, version: 1 as const,
    validate(value: unknown) {
      if (check(value)) return { value: value as Record<string, unknown> };
      return { issues: [{ message: 'The supplied values do not match the approved schema.' }] };
    },
    jsonSchema: { input: () => schema, output: () => schema },
  } };
}

function bindArguments(selectors: Record<string, string>, args: Record<string, unknown>): OperationInput {
  const bag = { path: {}, query: {}, header: {}, body: {} } as Record<'path' | 'query' | 'header' | 'body', Record<string, unknown>>;
  for (const [name, selector] of Object.entries(selectors)) {
    const [location, field] = selector.split(':') as [keyof typeof bag, string];
    if (args[name] !== undefined) bag[location][field] = args[name];
  }
  return bag;
}

export type McpPolicy<Actor> = {
  name: string;
  version: string;
  origin: URL;
  actor?(request: Request): Promise<Actor | Response | null>;
  discover?(actor: Actor | null, capability: string): boolean;
  problem?(error: unknown): object | undefined;
};

export type McpGateway = <Actor>(operations: OperationRegistry<Actor>, policy: McpPolicy<Actor>) =>
  (request: Request) => Response | Promise<Response>;

declare module 'cordis' {
  interface Context {
    treeseedMcpGateway: McpGateway;
  }
}

export function createMcpGateway<Actor>(operations: OperationRegistry<Actor>, policy: McpPolicy<Actor>) {
  const { tools, resources, bundle } = operations.contracts;
  const registeredTools = Object.entries(tools).flatMap(([name, definition]) => {
    if (!operations.has(definition.operationId)) return [];
    const schemas = { inputSchema: standardSchema(bundle(definition.inputSchema), policy.name),
      outputSchema: standardSchema(bundle(definition.outputSchema), policy.name) };
    return [{ name, definition, schemas }];
  });

  function serverFor(principal: Actor | null) {
    const server = new McpServer({ name: policy.name, version: policy.version });
    for (const { name, definition, schemas } of registeredTools) {
      if (policy.discover && !policy.discover(principal, definition.policy.capability)) continue;
      const { description, annotations } = definition;
      server.registerTool(name, { description, annotations, ...schemas }, async args => {
        try {
          const { result } = await operations.invoke(definition.operationId, bindArguments(definition.argumentBindings, args as Record<string, unknown>), principal, 'mcp');
          const output = { ok: true, result };
          return { content: [{ type: 'text', text: JSON.stringify(output) }], structuredContent: output };
        } catch (error) {
          const known = policy.problem?.(error);
          if (!known) console.error('The MCP operation failed.', error);
          const output = { ok: false, problem: known ?? { code: 'unavailable', message: 'This capability is unavailable.' } };
          return { isError: true, content: [{ type: 'text', text: JSON.stringify(output) }], structuredContent: output };
        }
      });
    }
    for (const resource of Object.values(resources)) {
      const contract = operations.contracts.operations.get(resource.operationId)?.operation['x-policy'];
      if (!operations.has(resource.operationId) || (policy.discover && (!contract || !policy.discover(principal, contract.capability)))) continue;
      server.registerResource(resource.name, new ResourceTemplate(resource.uriTemplate, { list: undefined }), { mimeType: resource.mimeType }, async (uri, args) => {
        try {
          const { result } = await operations.invoke(resource.operationId, bindArguments(resource.argumentBindings, args), principal, 'mcp');
          return { contents: [{ uri: uri.href, mimeType: resource.mimeType, text: JSON.stringify(result) }] };
        } catch (error) {
          if (!policy.problem?.(error)) console.error('The MCP resource read failed.', error);
          throw new ResourceNotFoundError(uri.href, 'The requested resource is unavailable.');
        }
      });
    }
    return server;
  }

  return async (request: Request) => {
    const origin = request.headers.get('origin');
    if (request.headers.get('host') !== policy.origin.host || (origin !== null && origin !== policy.origin.origin)) {
      return new Response(null, { status: 403 });
    }
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    const actor = await policy.actor?.(request) ?? null;
    if (actor instanceof Response) return actor;
    return createMcpHandler(() => serverFor(actor), { legacy: 'reject' }).fetch(request);
  };
}
