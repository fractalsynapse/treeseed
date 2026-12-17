import { definePlugin } from '../../sdk/src/sdk.ts';
import { createApplication } from './application.ts';
import type {} from './runtime.ts';

export default definePlugin({
  mount(ctx) {
    ctx.provide('treeseedApplication', createApplication(ctx.treeseedProfile, {
      web: ctx.treeseedWebGateway,
      api: ctx.treeseedApiGateway,
      mcp: ctx.treeseedMcpGateway,
    }));
  },
});
