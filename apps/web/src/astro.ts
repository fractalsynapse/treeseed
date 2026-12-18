import { existsSync, writeFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AstroIntegration } from 'astro';
import type { SiteRoute } from './catalog.ts';
import { checkProductionInput, type PluginPlan } from '../../../packages/runtime/src/profile.ts';

export function profileIntegration(plan: PluginPlan, catalog?: Readonly<Record<string, SiteRoute>>): AstroIntegration {
  if (catalog) {
    for (const { id, pattern } of plan.routes) {
      const approved = Object.hasOwn(catalog, id) ? catalog[id]?.path : undefined;
      if (approved?.replace(/\{([^}]+)\}/g, '[$1]') !== pattern && !(id === 'not-found' && pattern === '/404')) {
        throw new Error(`TreeSeed route ${id} (${pattern}) differs from the product sitemap.`);
      }
    }
  }
  const componentPrefix = 'virtual:treeseed/web-components/';
  return {
    name: 'treeseed-profile',
    hooks: {
      'astro:config:setup': ({ injectRoute, updateConfig }) => {
        updateConfig({ vite: { plugins: [{
          name: 'treeseed-web-components',
          resolveId(id) {
            if (!id.startsWith(componentPrefix)) return;
            const name = id.slice(componentPrefix.length);
            const filename = plan.webComponents.get(name);
            if (!filename) throw new Error(`Missing Web component: ${name}.`);
            return '\0' + id;
          },
          load(id) {
            if (!id.startsWith('\0' + componentPrefix)) return;
            const filename = plan.webComponents.get(id.slice(componentPrefix.length + 1));
            return `export { default } from ${JSON.stringify(filename)};`;
          },
        }, {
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
