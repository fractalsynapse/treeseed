import { readFileSync } from 'node:fs';
import { createMcpGateway } from '../application/mcp.ts';
import { createHttpGateway } from '../application/transport.ts';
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
  app.route('/', createHttpGateway(registry, {
    notFound: { message: 'Release unavailable.' },
    problem: error => error instanceof PublishingError ? { status: error.status, body: { message: error.message } } : undefined,
  }));
  app.post('/mcp', context => createMcpGateway(registry, {
    name: 'treeseed', version: '0.1.0', origin,
    problem: error => error instanceof PublishingError ? { message: error.message } : undefined,
  })(context.req.raw));
}
