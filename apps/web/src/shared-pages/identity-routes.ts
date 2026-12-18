import { definePlugin } from '../../../../packages/sdk/src/sdk.ts';

export default definePlugin({
  catalogScoped: true,
  routes: [
    {id: 'account-recovery', entrypoint: './sign-in-recovery.astro', components: ['authLayout']},
    {id: 'sign-in', entrypoint: './sign-in.astro', components: ['authLayout']},
  ],
});
