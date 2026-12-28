import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { parse } from 'yaml';
import type { NativeRoute } from '../packages/sdk/src/sdk.ts';

const root = new URL('../', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, root), 'utf8');
const design = read('docs/design-index.md');
const gallery = read('docs/mockups/README.md');
const routes = {
  ...parse(read('apps/web/specs/sitemap.yaml')).routes,
  ...parse(read('apps/web/specs/knowledge-sitemap.yaml')).routes,
} as Record<string, { path: string; operations: string[] }>;
for (const [id, route] of Object.entries(routes)) {
  assert.ok(design.includes(route.path), `Document the ${id} route at ${route.path}.`);
  for (const operation of route.operations) assert.ok(design.includes('`' + operation + '`'), `Document the ${operation} operation.`);
}
const profile = new URL('profiles/publication/cordis.yml', root);
const { patches } = parse(readFileSync(profile, 'utf8')) as { patches: { insert?: { name: string }[] }[] };
const features = patches.flatMap(patch => patch.insert ?? []).filter(entry => entry.name.includes('/apps/web/src/publishing/'));
const handlers = (await Promise.all(features.map(async ({ name }) => {
  const plugin = await import(new URL(name.replace(/\.js$/, '.ts'), profile).href) as { default: { native?: NativeRoute[] } };
  return plugin.default.native ?? [];
}))).flat();
for (const { id, path } of handlers) {
  assert.ok(design.includes('`' + id + '`') && design.includes(path), `Document the native ${id} handler at ${path}.`);
}
const paths = {
  ...parse(read('apps/api/specs/openapi.yaml')).paths,
  ...parse(read('apps/api/specs/knowledge-openapi.yaml')).paths,
} as Record<string, Record<string, { operationId?: string }>>;
const operations = Object.values(paths).flatMap(path => Object.values(path).flatMap(entry => entry.operationId ?? []));
for (const operation of operations) assert.ok(design.includes('`' + operation + '`'), `Document the ${operation} HTTP binding.`);
const { resources, tools } = parse(read('apps/mcp/specs/mcp.yaml')) as {
  resources: Record<string, { operationId: string }>; tools: Record<string, { operationId: string }>;
};
const bindings = Object.entries({ ...resources, ...tools });
for (const [id, binding] of bindings) {
  assert.ok(design.includes('`' + id + '`') && design.includes('`' + binding.operationId + '`'), `Document the MCP binding ${id}.`);
}

const artwork = new URL('docs/mockups/', root);
const files = readdirSync(artwork).filter(name => name.endsWith('.png')).sort();
const references = new Set([...gallery.matchAll(/\]\(([^)]+\.png)\)/g)].map(match => match[1]));
assert.deepEqual([...references].sort(), files, 'The gallery must reference every PNG.');
const hashes = new Set<string>();
const stemCounts = new Map<string, number>();
for (const file of files) {
  const pair = /^(.*)-(desktop|mobile)\.png$/.exec(file);
  assert.ok(pair, `${file} needs a desktop or mobile suffix.`);
  const [, stem, viewport] = pair;
  stemCounts.set(stem, (stemCounts.get(stem) ?? 0) + 1);
  const image = readFileSync(new URL(file, artwork));
  assert.equal(image.subarray(1, 4).toString(), 'PNG', file);
  assert.equal(image.readUInt32BE(16), viewport === 'desktop' ? 1440 : 390, file);
  const hash = createHash('sha256').update(image).digest('hex');
  assert.ok(!hashes.has(hash), `${file} duplicates artwork already indexed. Share its reference.`);
  hashes.add(hash);
}
for (const [stem, count] of stemCounts) assert.equal(count, 2, `Capture both widths for ${stem}.`);
console.log(`Design catalog covers ${Object.keys(routes).length} Astro routes, ${handlers.length} native handlers, ${operations.length} HTTP operations, ${bindings.length} MCP binding${bindings.length === 1 ? '' : 's'} and ${stemCounts.size} responsive states.`);
