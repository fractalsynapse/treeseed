export const openApiCatalog = new URL('../specs/openapi.yaml', import.meta.url);

export type OperationPolicy = { actor: string; scope: string; capability: string; effect: string };
export type ApiOperation = { operationId: string; 'x-phase': string; 'x-policy': OperationPolicy; [key: string]: unknown };
export type OpenApiCatalog = { paths: Record<string, Record<string, ApiOperation>>; components?: Record<string, unknown> };
