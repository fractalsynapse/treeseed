import type { AnySchema } from 'ajv';
import type { OperationPolicy } from '../../api/src/catalog.ts';

export const mcpCatalog = new URL('../specs/mcp.yaml', import.meta.url);

type McpBinding = { operationId: string; uiRoute?: string; argumentBindings: Record<string, string> };
type McpTool = McpBinding & {
  phase: string;
  policy: OperationPolicy;
  description: string;
  inputSchema: AnySchema;
  outputSchema: AnySchema;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
};
type McpResource = McpBinding & { name: string; mimeType: string; uriTemplate: string; schema: AnySchema };
export type McpCatalog = {
  transport: { product: { endpoint: string } };
  bindings: { browserOnly: string[] };
  tools: Record<string, McpTool>;
  resources: Record<string, McpResource>;
};
