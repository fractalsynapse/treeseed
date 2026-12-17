import { definePlugin } from '../../../packages/sdk/src/sdk.ts';
import { astroRequestHandler } from './server.ts';

export default definePlugin({
  mount(ctx) {
    ctx.provide('treeseedWebGateway', astroRequestHandler);
  },
});
