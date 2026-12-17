import { definePlugin } from '../../sdk/src/sdk.ts';
import { createApplication } from './application.ts';
import type {} from './runtime.ts';

export default definePlugin({
  provides: ['treeseedApplication'],
  inputs: ['./../../../apps/cli', './../..'],
  inject: ['treeseedWebGateway','treeseedApiGateway','treeseedMcpGateway'],
  apply(ctx) {
    ctx.provide('treeseedApplication', createApplication(ctx.treeseedProfile, {
      web: ctx.treeseedWebGateway,
      api: ctx.treeseedApiGateway,
      mcp: ctx.treeseedMcpGateway,
    }));
  },
});
