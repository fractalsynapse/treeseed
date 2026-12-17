import assert from 'node:assert/strict';
import test from 'node:test';
import { loadContracts, type ContractSource } from '../../sdk/src/contracts.ts';
import { createOperationRegistry } from '../src/operations.ts';

const catalogs = {
  'sitemap.yaml': { routes: {} },
  'mcp.yaml': { transport: { product: { endpoint: '/mcp' } }, bindings: { browserOnly: [] }, tools: {}, resources: {} },
  'openapi.yaml': { components: {}, paths: { '/record/{id}': { get: {
    operationId: 'getRecord',
    parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', pattern: '^record_' } }],
    responses: { 200: { content: { 'application/json': { schema: { type: 'string' } } } } },
  } } } },
};
const source: ContractSource = <T>(file: keyof typeof catalogs) => catalogs[file] as T;

test('profile operation replacement still enforces the product authorization and contract', async () => {
  const registry = createOperationRegistry<{ reader: boolean }>(loadContracts(source), {
    problem: (_status, _code, message) => new Error(message),
    authorize(_method, actor) { if (!actor?.reader) throw new Error('Access denied.'); },
  });
  const input = { path: { id: 'record_id' }, query: {}, header: {} };
  assert.throws(() => registry.applyContributions([]), /Missing required operations: getRecord/);
  registry.register('getRecord', () => 'default');
  const handle = () => 'replacement';
  assert.throws(() => registry.applyContributions([{ id: 'getRecord', replace: false, handle }]), /already mounted/);
  assert.throws(() => registry.applyContributions([{ id: 'invented', replace: false, handle }]), /Unknown approved operation/);
  registry.applyContributions([{ id: 'getRecord', replace: true, handle }]);
  await assert.rejects(registry.invoke('getRecord', input, null, 'api'), /Access denied/);
  await assert.rejects(registry.invoke('getRecord', { ...input, path: { id: 'invalid' } }, { reader: true }, 'mcp'), /Invalid path/);
  for (const channel of ['api', 'mcp'] as const) {
    assert.deepEqual(await registry.invoke('getRecord', input, { reader: true }, channel), { status: 200, result: 'replacement' });
  }
});
