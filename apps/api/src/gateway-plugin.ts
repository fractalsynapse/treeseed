import { definePlugin } from '../../../packages/sdk/src/sdk.ts';
import { createHttpGateway, type ApiGateway } from './gateway.ts';

const apiGateway: ApiGateway = (operations, policy) => createHttpGateway(operations, policy).fetch;

export default definePlugin({
  mount(ctx) {
    ctx.provide('treeseedApiGateway', apiGateway);
  },
});
