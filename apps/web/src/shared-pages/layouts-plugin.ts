import { definePlugin } from '../../../../packages/sdk/src/sdk.ts';

export default definePlugin({
  defaultComponentProvider: true,
  webComponents: {
    workspaceLayout: './DefaultWorkspaceLayout.astro',
    projectLayout: './DefaultWorkspaceLayout.astro',
    authLayout: './DefaultPublicLayout.astro',
    publicLayout: './DefaultPublicLayout.astro',
    publicPageFrame: './DefaultPageFrame.astro',
  },
});
