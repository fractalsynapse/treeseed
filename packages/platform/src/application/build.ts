import { readFileSync } from 'node:fs';

import { parse } from 'yaml';
import type { SiteRoute } from '../contracts.ts';
import { profileIntegration } from '../astro.ts';
import type { PluginPlan } from '../profile.ts';

export async function buildWeb(filename: string, plan: PluginPlan) {
  if (!plan.web) {
    if (plan.webDirectory) throw new Error('Declare the web source and sitemap in a plugin before running trsd build.');
    return;
  }
  const [{ build }, { default: node }, { default: react }] = await Promise.all([
    import('astro'), import('@astrojs/node'), import('@astrojs/react'),
  ]);
  const { web } = plan;
  const { routes } = parse(readFileSync(web.sitemap, 'utf8')) as { routes: Record<string, SiteRoute> };
  await build({
    configFile: false,
    root: plan.root,
    srcDir: web.source,
    output: 'server',
    adapter: node({ mode: 'middleware', staticHeaders: true }),
    integrations: [react(), profileIntegration(filename, routes)],
    server: { host: '127.0.0.1' },
    // The packaged host overwrites Host and forwarding headers from the runtime origin.
    security: { allowedDomains: [{}] },
  });
}
