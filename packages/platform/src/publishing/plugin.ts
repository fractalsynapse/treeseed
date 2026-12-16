import { getRequestListener } from '@hono/node-server';
import { astroRequestHandler, productRequestHandler } from '../application/host.ts';
import { definePlugin, type Application } from '../sdk.ts';
import type { ProductApplication } from '../application/host.ts';
import { publishingOrigin } from './config.ts';
import { publishingWeb } from './web.ts';

export default definePlugin({
  async mount(ctx) {
    const origin = publishingOrigin();
    const pool = ctx.publishingDatabase;
    const render = ctx.treeseedProfile.web ? await astroRequestHandler(ctx.treeseedProfile) : undefined;
    let handle: Application['handle'];
    let product: ProductApplication | undefined;
    const defaultHost = process.env.HOST ?? '127.0.0.1';
    const defaultPort = Number(process.env.PORT ?? (origin.port || (origin.protocol === 'https:' ? 443 : 80)));
    const ready = async () => { await pool.query('SELECT 1'); };
    ctx.provide('treeseedApplication', {
      get host() { return product?.host ?? defaultHost; },
      get port() { return product?.port ?? defaultPort; },
      async configureOperations(operations) {
        product = ctx.get('treeseedProduct');
        if (product) {
          if (!render) throw new Error('The product plugin requires a packaged Astro build.');
          product.configureOperations(operations);
          handle = productRequestHandler(ctx.treeseedMounts, product, render(product));
          return;
        }
        const identity = await ctx.publishingIdentity(origin);
        const web = publishingWeb(origin, identity, ctx.publishingRecords, ready, operations, ctx.publishingPresentation);
        const execute = getRequestListener(web.fetch, { overrideGlobalObjects: false });
        if (!render) throw new Error('Build the TreeSeed publishing bundle with trsd build.');
        const originSettings = {
          origin, host: defaultHost, port: defaultPort,
          configureOperations() {},
          async locals() { return { publishingRequest: (request: Request) => web.fetch(request) }; },
        };
        const renderPage = render(originSettings);
        handle = (request, response) => {
          const { pathname } = new URL(request.url ?? '/', origin);
          if (pathname === '/readyz' || pathname === '/theme.css' || pathname.startsWith('/fonts/') ||
            pathname.startsWith('/api/') || pathname === '/mcp' || pathname.startsWith('/auth/') || pathname.endsWith('/download')) {
            return execute(request, response);
          }
          return renderPage(request, response);
        };
      },
      handle(request, response) { return handle(request, response); },
    });
  },
});
