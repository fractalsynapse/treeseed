import { getRequestListener } from '@hono/node-server';
import { definePlugin } from '../sdk.ts';
import { publishingOrigin } from './config.ts';
import { publishingWeb } from './web.ts';

export default definePlugin({
  async mount(ctx) {
    const origin = publishingOrigin();
    const pool = ctx.publishingDatabase;
    let handle: ReturnType<typeof getRequestListener>;
    const ready = async () => { await pool.query('SELECT 1'); };
    ctx.provide('treeseedApplication', {
      host: process.env.HOST ?? '127.0.0.1',
      port: Number(process.env.PORT ?? (origin.port || (origin.protocol === 'https:' ? 443 : 80))),
      configureOperations(operations) {
        const web = publishingWeb(origin, ctx.publishingIdentity, ctx.publishingRecords, ready, operations, ctx.publishingPresentation);
        handle = getRequestListener(web.fetch, { overrideGlobalObjects: false });
      },
      handle(request, response) { return handle(request, response); },
    });
  },
});
