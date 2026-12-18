import { loadContracts, type ContractFile } from '../../sdk/src/contracts.ts';

type Entries = Record<string, unknown>;

function entries(value: unknown, label: string): Entries {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Expected a mapping for ${label}.`);
  return value as Entries;
}

function extend(base: unknown, fragment: unknown, label: string): Entries {
  const existing = entries(base, label);
  const additions = entries(fragment, label);
  for (const key of Object.keys(additions)) {
    if (Object.hasOwn(existing, key)) throw new Error(`Duplicate catalog contribution: ${label} ${key}.`);
  }
  return { ...existing, ...additions };
}

function extendGroups(base: unknown, fragment: unknown, label: string) {
  const existing = entries(base, label);
  const additions = Object.fromEntries(Object.entries(entries(fragment, label)).map(([key, fields]) =>
    [key, extend(existing[key], fields, `${label} ${key}`)]));
  return { ...existing, ...additions };
}

function fragmentFields(document: unknown, fields: string[], file: ContractFile) {
  const fragment = entries(document, file);
  for (const key of Object.keys(fragment)) {
    if (!fields.includes(key)) throw new Error(`Catalog fragment cannot set ${file} ${key}.`);
  }
  return fragment;
}

function browserOnly(value: unknown) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some(entry => typeof entry !== 'string')) {
    throw new Error('The MCP browserOnly contribution must be a list of operation IDs.');
  }
  return value as string[];
}

export function assembleProductContracts(read: (file: ContractFile) => unknown, additions: (file: ContractFile) => unknown[]) {
  const sitemap = entries(read('sitemap.yaml'), 'sitemap.yaml');
  const api = entries(read('openapi.yaml'), 'openapi.yaml');
  const mcp = entries(read('mcp.yaml'), 'mcp.yaml');
  for (const contribution of additions('sitemap.yaml')) {
    const { routes } = fragmentFields(contribution, ['routes'], 'sitemap.yaml');
    sitemap.routes = extend(sitemap.routes, routes, 'sitemap route');
  }
  for (const contribution of additions('openapi.yaml')) {
    const { paths, components } = fragmentFields(contribution, ['paths', 'components'], 'openapi.yaml');
    api.paths = extendGroups(api.paths, paths, 'HTTP path');
    api.components = extendGroups(api.components, components, 'OpenAPI components');
  }
  for (const contribution of additions('mcp.yaml')) {
    const { tools, resources, bindings } = fragmentFields(contribution, ['tools', 'resources', 'bindings'], 'mcp.yaml');
    mcp.tools = extend(mcp.tools, tools, 'MCP tool');
    mcp.resources = extend(mcp.resources, resources, 'MCP resource');
    const existing = entries(mcp.bindings, 'MCP bindings');
    const incoming = fragmentFields(bindings, ['browserOnly'], 'mcp.yaml');
    mcp.bindings = { ...existing, browserOnly: [...new Set([...browserOnly(existing.browserOnly), ...browserOnly(incoming.browserOnly)])] };
  }
  for (const id of Object.keys(entries(mcp.tools, 'MCP tools'))) {
    if (Object.hasOwn(entries(mcp.resources, 'MCP resources'), id)) throw new Error(`Duplicate MCP binding: ${id}.`);
  }
  const documents = { 'sitemap.yaml': sitemap, 'openapi.yaml': api, 'mcp.yaml': mcp };
  return loadContracts(<T>(filename: ContractFile) => documents[filename] as T);
}
