import { readFileSync } from 'node:fs';

import { parse } from 'yaml';
import type { SitemapCatalog } from './catalog.ts';
import { profileIntegration } from './astro.ts';
import type { PluginPlan } from '../../../packages/runtime/src/profile.ts';

export async function buildWeb(filename: string, plan: PluginPlan) {
  if (!plan.catalogs) return;
  const [{ build }, { default: node }, { default: react }] = await Promise.all([
    import('astro'), import('@astrojs/node'), import('@astrojs/react'),
  ]);
  const { routes } = parse(readFileSync(plan.catalogs.sitemap, 'utf8')) as SitemapCatalog;
  await build({
    configFile: false,
    root: plan.root,
    srcDir: new URL('./host/', import.meta.url).pathname,
    output: 'server',
    publicDir: new URL('./host/static/', import.meta.url).pathname,
    adapter: node({ mode: 'middleware', staticHeaders: true }),
    integrations: [react(), profileIntegration(filename, routes)],
    vite: { ssr: { external: ['@fractalsynapse/treeseed/web/request'] } },
    server: { host: '127.0.0.1' },
    // The packaged host overwrites Host and forwarding headers from the runtime origin.
    security: { allowedDomains: [{}] },
  });
}
