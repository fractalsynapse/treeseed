import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import type {} from './collections.ts';
import type {} from './collection-dispositions.ts';

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingCollections'],
  operations: defineOperations<never>()(ctx => ({ collections: ctx.publishingCollections, dispositions: ctx.get('publishingReleaseDispositions') }), {
    listPublishedCollections: ({ collections }) => () => collections.publicLibrary(),
    getPublishedRelease: ({ collections, dispositions }) => async ({ path }) => {
      const slug = String(path.slug);
      const { id, title, manifest, markdown } = await collections.publicRelease(slug, String(path.release));
      const corrections = await dispositions?.publicCorrections(slug, id);
      return { id, title, manifest, markdown, ...(corrections && { corrections }) };
    },
  }),
});
