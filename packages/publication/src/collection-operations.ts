import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import type {} from './collections.ts';

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingCollections'],
  operations: defineOperations<never>()(ctx => ctx.publishingCollections, {
    listPublishedCollections: collections => () => collections.publicLibrary(),
    getPublishedRelease: collections => async ({ path }) => {
      const { id, title, manifest, markdown } = await collections.publicRelease(String(path.slug), String(path.release));
      return { id, title, manifest, markdown };
    },
  }),
});
