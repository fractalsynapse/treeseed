import { definePlugin } from '../sdk.ts';
import { publishingStore } from '../publishing.ts';
import type {} from './document-versions.ts';
import type {} from './release-service.ts';
import type {} from './services.ts';

export default definePlugin({
  mount(ctx) {
    ctx.provide('publishingRecords', publishingStore(
      ctx.publishingDatabase, ctx.publishingPolicy, ctx.publishingReleaseService, ctx.publishingDocumentVersions));
  },
});
