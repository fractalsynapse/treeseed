import { definePlugin } from '../../../../packages/sdk/src/sdk.ts';

export default definePlugin({
  catalogScoped: true,
  routes: [
    {id: 'projects', entrypoint: './project-directory.astro', components: ['projectLayout']},
    {id: 'project', entrypoint: './project.astro', components: ['projectLayout', 'projectRelated', 'projectReporting']},
    {id: 'project-new', entrypoint: './project-new.astro', components: ['projectLayout']},
  ],
});
