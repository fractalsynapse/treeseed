import { fileURLToPath } from 'node:url';
import { defineConfig } from "astro/config";
import node from "@astrojs/node";
import react from "@astrojs/react";

import { profileIntegration } from './packages/platform/src/astro.ts';

const site = new URL(process.env.TEAMSEED_ORIGIN ?? "http://127.0.0.1:4321");

export default defineConfig({
  output: "server",
  srcDir: "./apps/web/src",
  adapter: node({ mode: "middleware", staticHeaders: true }),
  integrations: [react(), profileIntegration(fileURLToPath(new URL('./treeseed-compat.json', import.meta.url)))],
  server: { host: "127.0.0.1" },
  security: {
    allowedDomains: [{
      protocol: site.protocol.slice(0, -1),
      hostname: site.hostname,
      port: site.port || (site.protocol === "https:" ? "443" : "80"),
    }],
  },
});
