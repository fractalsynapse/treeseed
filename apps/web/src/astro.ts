import { existsSync, writeFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AstroIntegration } from 'astro';
import type { SiteRoute } from './catalog.ts';
import { checkProductionInput, resolveLockedProfile } from '../../../packages/runtime/src/profile.ts';

export function profileIntegration(filename: string, catalog?: Readonly<Record<string, SiteRoute>>): AstroIntegration {
  const plan = resolveLockedProfile(filename);
  if (catalog) {
    for (const { id, pattern } of plan.routes) {
      const approved = Object.hasOwn(catalog, id) ? catalog[id]?.path : undefined;
      if (approved?.replace(/\{([^}]+)\}/g, '[$1]') !== pattern && !(id === 'not-found' && pattern === '/404')) {
        throw new Error(`TreeSeed route ${id} (${pattern}) differs from the product sitemap.`);
      }
    }
  }
  return {
    name: 'treeseed-profile',
    hooks: {
      'astro:config:setup': ({ injectRoute, updateConfig }) => {
        updateConfig({ vite: { plugins: [{
          name: 'treeseed-production-inputs',
          enforce: 'pre',
          load(id) {
            const filename = id.split('?')[0]!;
            if (isAbsolute(filename) && existsSync(filename)) checkProductionInput(plan, filename);
          },
        }] } });
        for (const route of plan.routes) injectRoute({ pattern: route.pattern, entrypoint: pathToFileURL(route.entrypoint) });
      },
      'astro:build:done': ({ dir }) => {
        writeFileSync(new URL('treeseed-profile.json', dir), JSON.stringify({ digest: plan.digest }) + '\n');
      },
    },
  };
}
