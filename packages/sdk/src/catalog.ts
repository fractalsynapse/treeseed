import AjvDefault, { type Ajv as AjvInstance } from 'ajv';
import type { PluginManifest } from './sdk.ts';

export type Selection = { manifest: string; config?: unknown } | { core: string }
  | { package: string; version: string; plugin?: string; config?: unknown };
export type Profile = {
  sdk: 2;
  name: string;
  extends?: string;
  product?: Selection;
  plugins?: Selection[];
  replace?: Record<string, string>;
  required?: string[];
};

const localName = /^[a-z][a-z0-9-]{0,78}$/;
const ajv = new (AjvDefault as unknown as new (options: object) => AjvInstance)({ allErrors: true, strict: true });
const string = { type: 'string', minLength: 1 };
const names = { type: 'array', items: string, uniqueItems: true };
const selection = { oneOf: [
  { type: 'object', required: ['core'], properties: { core: { type: 'string', pattern: localName.source } }, additionalProperties: false },
  { type: 'object', required: ['manifest'], properties: { manifest: string, config: {} }, additionalProperties: false },
  { type: 'object', required: ['package', 'version'], properties: {
    package: string, version: string, plugin: { type: 'string', pattern: localName.source }, config: {},
  }, additionalProperties: false },
] };
export const profileSchema = {
  type: 'object', required: ['sdk', 'name'], additionalProperties: false,
  properties: {
    sdk: { const: 2 }, name: { type: 'string', pattern: localName.source },
    extends: string, product: selection, plugins: { type: 'array', items: selection },
    replace: { type: 'object', additionalProperties: string }, required: names,
  },
};
export const pluginManifestSchema = {
  type: 'object', required: ['id', 'sdk', 'entry'], additionalProperties: false,
  properties: {
    id: { type: 'string', pattern: localName.source }, sdk: { type: 'integer' }, entry: string,
    requires: names, provides: names, operations: names, commands: names, migrations: names, prepare: { type: 'boolean' }, prepareRequires: names,
    inputs: names, transport: { const: true }, requestContext: { const: true }, readiness: { const: true },
    catalogs: { type: 'object', required: ['sitemap', 'openapi', 'mcp'], additionalProperties: false,
      properties: { sitemap: string, openapi: string, mcp: string } },
    commandRequires: { type: 'object', additionalProperties: names },
    native: { type: 'array', items: { type: 'object', required: ['id', 'method', 'path'], additionalProperties: false,
      properties: { id: string, method: { enum: ['GET', 'POST'] }, path: string, fallthrough: { type: 'boolean' } } } },
    configSchema: { anyOf: [{ type: 'object' }, { type: 'boolean' }] },
    routes: { type: 'array', items: {
      type: 'object', required: ['id', 'pattern', 'entrypoint'], additionalProperties: false,
      properties: { id: string, pattern: { type: 'string', pattern: '^/' }, entrypoint: string },
    } },
  },
};

const validateProfile = ajv.compile<Profile>(profileSchema);
const validateManifest = ajv.compile<PluginManifest>(pluginManifestSchema);

export function checkedProfile(value: unknown): Profile {
  if (!validateProfile(value)) throw new Error(`Invalid TreeSeed profile: ${ajv.errorsText(validateProfile.errors)}`);
  return value;
}

export function checkedManifest(value: unknown, filename: string): PluginManifest {
  if (!validateManifest(value)) throw new Error(`Invalid plugin manifest ${filename}: ${ajv.errorsText(validateManifest.errors)}`);
  return value;
}

export function checkPluginConfig(manifest: PluginManifest, config?: unknown) {
  if (manifest.configSchema !== undefined) {
    const validate = ajv.compile(manifest.configSchema);
    if (!validate(config ?? {})) throw new Error(`Invalid config for ${manifest.id}: ${ajv.errorsText(validate.errors)}`);
  } else if (config !== undefined) throw new Error(`Plugin ${manifest.id} declares no config schema.`);
}
