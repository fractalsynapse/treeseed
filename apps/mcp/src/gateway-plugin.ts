import { definePlugin } from '../../../packages/sdk/src/sdk.ts';
import { createMcpGateway } from './gateway.ts';

export default definePlugin({
  mount(ctx) {
    ctx.provide('treeseedMcpGateway', createMcpGateway);
  },
});
