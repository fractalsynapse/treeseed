import { getRequestListener } from '@hono/node-server';
import { definePlugin } from '../sdk.ts';
import { publishingOrigin } from './services.ts';
import { publishingWeb } from './web.ts';

export default definePlugin({
  async mount(ctx) {
    const origin = publishingOrigin();
    const pool = ctx.publishingDatabase;
    const web = publishingWeb(origin, ctx.publishingIdentity, ctx.publishingRecords, async () => { await pool.query('SELECT 1'); });
    ctx.provide('treeseedApplication', {
      host: process.env.HOST ?? '127.0.0.1',
      port: Number(process.env.PORT ?? (origin.port || (origin.protocol === 'https:' ? 443 : 80))),
      handle: getRequestListener(web.fetch, { overrideGlobalObjects: false }),
    });
  },
});
