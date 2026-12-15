import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { AstroIntegration } from 'astro';
import { resolveLockedProfile } from './profile.ts';

export function profileIntegration(filename: string): AstroIntegration {
  const plan = resolveLockedProfile(filename);
  return {
    name: 'treeseed-profile',
    hooks: {
      'astro:config:setup': ({ injectRoute }) => {
        for (const route of plan.routes) injectRoute({ pattern: route.pattern, entrypoint: pathToFileURL(route.entrypoint) });
      },
      'astro:build:done': ({ dir }) => {
        writeFileSync(new URL('treeseed-profile.json', dir), JSON.stringify({ digest: plan.digest }) + '\n');
      },
    },
  };
}
