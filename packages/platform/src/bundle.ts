import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Selection } from './profile.ts';

export function publishingBundle(): Selection[] {
  const root = new URL('../', import.meta.url);
  return ['database', 'policy', 'releases', 'document-versions', 'data-access', 'records', 'identity', 'presentation', 'web'].map(id => ({
    manifest: fileURLToPath(new URL(`treeseed-plugin-publishing-${id}.json`, root)),
  }));
}

export function publishingBundleVersion(): string {
  return (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
}
