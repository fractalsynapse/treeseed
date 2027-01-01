import type { Context } from 'cordis';
import { definePlugin } from '../../../../packages/sdk/src/sdk.ts';
import { publishingPageOperations } from './browser-plugin.ts';

const transferAdapter = (ctx: Context) => ({ transfers: ctx.publishingTransfers, preservation: ctx.get('publishingPreservation') });

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingBrowser', 'publishingTransfers'],
  routes: [
    {id: 'transfer-preview', pattern: '/work/transfers/[exportId]/preview', entrypoint: './../pages/publishing-transfer-preview.astro'},
    {id: 'publishing-restore-approval', pattern: '/work/transfers/restore/[review]', entrypoint: './../pages/publishing-restore-approval.astro'},
    {id: 'publishing-transfers', pattern: '/work/transfers', entrypoint: './../pages/publishing-transfers.astro'},
  ],
  operations: publishingPageOperations(['publishingTransfers', 'submitPublishingTransfer', 'publishingRestoreApproval', 'decidePublishingRestore'], transferAdapter),
  requestContext(ctx) {
    const browser = ctx.publishingBrowser(transferAdapter(ctx));
    return async () => ({
      publishingTransferPreview: (await browser()).transferPreview,
    });
  },
});
