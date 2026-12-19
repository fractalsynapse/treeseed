import { definePlugin } from '../../../../packages/sdk/src/sdk.ts';

export default definePlugin({
  catalogScoped: true,
  routes: [
    {id: 'not-found', pattern: '/404', forOperation: 'getPublicRecord', entrypoint: './unavailable.astro', components: ['publicLayout']},
    {id: 'public-edition', entrypoint: './public-edition.astro', components: ['publicLayout']},
    {id: 'public-version', entrypoint: './public-edition.astro', components: ['publicLayout']},
    {id: 'public-record', entrypoint: './public-library.astro', components: ['publicLayout', 'publicPageFrame', 'publicBrand', 'publicTemplates']},
  ],
});
