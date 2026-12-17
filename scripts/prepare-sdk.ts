import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const output = new URL('packages/sdk/dist/', root);

// Ship the same relative app and package layout that the TypeScript build uses.
rmSync(output, { recursive: true, force: true });
for (const path of [
  'apps/api/specs',
  'apps/mcp/specs',
  'apps/web/specs',
  'apps/web/src/pages',
  'apps/web/src/host',
  'config/postgres/migrations',
  'packages/ui/src/public',
  'packages/ui/src/publishing.css',
  'packages/ui/src/theme.css',
  'profiles/publication/cordis.yml',
]) {
  const destination = new URL(path, output);
  mkdirSync(dirname(fileURLToPath(destination)), { recursive: true });
  cpSync(new URL(path, root), destination, { recursive: true });
}

const { version } = JSON.parse(readFileSync(new URL('packages/sdk/package.json', root), 'utf8')) as { version: string };
const sdkMetadata = new URL('packages/sdk/package.json', output);
mkdirSync(dirname(fileURLToPath(sdkMetadata)), { recursive: true });
writeFileSync(sdkMetadata, JSON.stringify({ version, type: 'module' }) + '\n');
