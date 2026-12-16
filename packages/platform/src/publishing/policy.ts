import { definePlugin } from '../sdk.ts';
import type { PublishingPolicy } from '../publishing.ts';
import type {} from './services.ts';

export const defaultPublishingPolicy: PublishingPolicy = {};

export default definePlugin({
  mount(ctx) {
    ctx.provide('publishingPolicy', defaultPublishingPolicy);
  },
});
