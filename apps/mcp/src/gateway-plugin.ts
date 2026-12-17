import { definePlugin } from '../../../packages/sdk/src/sdk.ts';
import { createMcpGateway } from './gateway.ts';

export default definePlugin({
  provides: ['treeseedMcpGateway'],
  inputs: ['./..'],
  apply(ctx) {
    ctx.provide('treeseedMcpGateway', createMcpGateway);
  },
});
