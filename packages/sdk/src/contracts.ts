import type { ApiOperation, OpenApiCatalog, OperationPolicy } from '../../../apps/api/src/catalog.ts';
import type { McpCatalog } from '../../../apps/mcp/src/catalog.ts';
import type { SitemapCatalog } from '../../../apps/web/src/catalog.ts';
import { schemaBundler } from './schema.ts';

export { compileSchema, schemaBundler, schemaType } from './schema.ts';

export type { SiteRoute } from '../../../apps/web/src/catalog.ts';

export type ContractFile = 'sitemap.yaml' | 'openapi.yaml' | 'mcp.yaml';
export type ContractSource = <T>(filename: ContractFile) => T;

export function mcpEndpoint(read: ContractSource) {
  return read<McpCatalog>('mcp.yaml').transport.product.endpoint;
}

export function loadContracts(readApprovedFile: ContractSource) {
  const mcp = readApprovedFile<McpCatalog>('mcp.yaml');
  const { routes } = readApprovedFile<SitemapCatalog>('sitemap.yaml');
  const api = readApprovedFile<OpenApiCatalog>('openapi.yaml');
  const components = api.components ?? {};
  const operations = new Map<string, { path: string; method: string; operation: ApiOperation }>();
  for (const [path, methods] of Object.entries(api.paths)) {
    for (const [method, operation] of Object.entries(methods)) {
      if (!operation.operationId) continue;
      if (operations.has(operation.operationId)) throw new Error(`Duplicate operation ${operation.operationId}.`);
      const inherited = methods.parameters as unknown as unknown[] | undefined;
      const overrides = operation.parameters as unknown[] | undefined;
      const parameters = new Map<string, unknown>();
      for (const parameter of [...inherited ?? [], ...overrides ?? []]) {
        const { $ref, name, in: location } = parameter as { $ref?: string; name?: string; in?: string };
        parameters.set($ref ?? `${location}:${name}`, parameter);
      }
      operations.set(operation.operationId, { path, method: method.toUpperCase(),
        operation: parameters.size ? { ...operation, parameters: [...parameters.values()] } : operation });
    }
  }

  for (const [routeId, route] of Object.entries(routes)) {
    for (const id of route.operations ?? []) {
      if (!operations.has(id)) throw new Error(`Sitemap route ${routeId} refers to unknown operation ${id}.`);
    }
  }

  const browserOnly = new Set(mcp.bindings.browserOnly);
  for (const [id, binding] of Object.entries({ ...mcp.tools, ...mcp.resources })) {
    const bound = operations.get(binding.operationId);
    if (!bound || browserOnly.has(binding.operationId)) throw new Error(`MCP binding ${id} uses an ineligible operation.`);
    if (binding.uiRoute && !Object.hasOwn(routes, binding.uiRoute)) throw new Error(`Unknown route on MCP binding ${id}.`);
    if ('policy' in binding) {
      const keys: (keyof OperationPolicy)[] = ['actor', 'scope', 'capability', 'effect'];
      if (binding.phase !== bound.operation['x-phase'] || keys.some((key) => binding.policy[key] !== bound.operation['x-policy'][key])) {
        throw new Error(`The policy on MCP tool ${id} differs from its HTTP operation.`);
      }
    }
  }

  return { routes, operations, mcpPath: mcp.transport.product.endpoint, tools: mcp.tools, resources: mcp.resources, components, bundle: schemaBundler(components) };
}

export type ApprovedContracts = ReturnType<typeof loadContracts>;
