import { definePlugin } from '../../../../packages/sdk/src/sdk.ts';
import { sharedPageClient } from './default-page-client.ts';
import { defaultWorkspacePages } from './default-workspace-pages.ts';
import { defaultArchivePages } from './default-archive-pages.ts';
import { defaultPublicPages } from './default-public-pages.ts';
import { defaultIdentityPages } from './default-identity-pages.ts';
import { defaultManagementPages } from './default-management-pages.ts';
import type { SharedPageContext } from './context.ts';
import { defaultReleasePages } from './default-release-pages.ts';
import { defaultDocumentPages } from './default-document-pages.ts';

export default definePlugin({
  requestContext(ctx) {
    const assemble = (): SharedPageContext => {
      const client = sharedPageClient(ctx);
      const identity = defaultIdentityPages(ctx, client);
      return { ...defaultWorkspacePages(client, identity.account.csrf), ...identity, releases: defaultReleasePages(client, identity.account.csrf),
        ...defaultArchivePages(ctx, client), ...defaultPublicPages(ctx, client), ...defaultDocumentPages(client),
        ...defaultManagementPages(client, identity.account.csrf) };
    };
    let pages: ReturnType<typeof assemble> | undefined;
    return async () => ({ defaultSharedPages: pages ??= assemble() });
  },
});
