import { definePlugin } from '../../../packages/sdk/src/sdk.ts';
import { astroRequestHandler } from './server.ts';

export default definePlugin({
  provides: ['treeseedWebGateway'],
  inputs: ['./..'],
  apply(ctx) {
    ctx.provide('treeseedWebGateway', astroRequestHandler);
  },
});
