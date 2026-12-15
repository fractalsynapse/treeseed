import { readFileSync } from 'node:fs';
import { createMcpHandler, McpServer, ResourceNotFoundError, ResourceTemplate } from '@modelcontextprotocol/server';
import { parse } from 'yaml';
import type { Env, Hono } from 'hono';
import type { SelectedOperation } from '../sdk.ts';
import { loadContracts } from '../contracts.ts';
import { createOperationRegistry } from '../operations.ts';
import { PublishingError, type publishingStore } from '../publishing.ts';

export function publicPublishingApi<Environment extends Env>(app: Hono<Environment>, origin: URL, store: ReturnType<typeof publishingStore>, contributions: readonly SelectedOperation[]) {
  const contracts = loadContracts(filename => parse(readFileSync(new URL('../../assets/publishing/' + filename, import.meta.url), 'utf8')));
  const registry = createOperationRegistry(contracts, { problem: (status, _code, message) => new PublishingError(status, message) });
  registry.register('listPublishedCollections', () => store.publicLibrary());
  registry.register('getPublishedRelease', async ({ path }) => {
    const { id, title, manifest, markdown } = await store.publicRelease(String(path.slug), String(path.release));
    return { id, title, manifest, markdown };
  });
  registry.applyContributions(contributions);
  for (const [id, { method }] of registry.entries()) {
    app.get(method.path.replace(/\{([^}]+)\}/g, ':$1'), async context => {
      try {
        const response = await registry.invoke(id, { path: context.req.param(), query: {}, header: {} }, null, 'api');
        return context.json(response.result);
      } catch (error) {
        if (error instanceof PublishingError) return context.json({ message: error.message }, error.status);
        throw error;
      }
    });
  }

  app.post('/mcp', async context => {
    const request = context.req.raw;
    const hosted = request.headers.get('host');
    const caller = request.headers.get('origin');
    if (hosted !== origin.host || (caller && caller !== origin.origin)) return context.text('Invalid MCP request origin.', 403);

    return createMcpHandler(() => {
      const server = new McpServer({ name: 'treeseed', version: '0.1.0' });
      for (const resource of Object.values(contracts.resources)) {
        server.registerResource(resource.name, new ResourceTemplate(resource.uriTemplate, { list: undefined }),
          { mimeType: resource.mimeType }, async (uri, args) => {
            try {
              const path = Object.fromEntries(Object.entries(resource.argumentBindings).map(([name, binding]) => [binding.slice(5), args[name]]));
              const { result } = await registry.invoke(resource.operationId, { path, header: {}, query: {} }, null, 'mcp');
              return { contents: [{ uri: uri.href, mimeType: resource.mimeType, text: JSON.stringify(result) }] };
            } catch (error) {
              if (!(error instanceof PublishingError)) throw error;
              throw new ResourceNotFoundError(uri.href, 'The requested release is unavailable.');
            }
          });
      }
      return server;
    }, { legacy: 'reject' }).fetch(request);
  });
}
