import { definePlugin } from '../../../../packages/sdk/src/sdk.ts';
import type { TransportPolicy } from '../../../../packages/sdk/src/sdk.ts';
import { readProductContracts } from '../../../../packages/runtime/src/profile.ts';
import { publishingOrigin } from '../../../../packages/runtime/src/config.ts';
import { PublishingError } from '../../../../packages/runtime/src/record-input.ts';
import { createWorkspaceTransport } from '../../../api/src/workspace-transport.ts';

export default definePlugin({
  transport(ctx): TransportPolicy<never> {
    const workspace = ctx.get('workspaceTransport');
    if (workspace) {
      const { catalogs, catalogFragments } = ctx.treeseedProfile;
      if (!catalogs) throw new Error('Workspace transport requires a product catalog.');
      return createWorkspaceTransport(workspace, readProductContracts(catalogs, catalogFragments).operations);
    }
    const origin = publishingOrigin();
    return {
      origin,
      host: process.env.HOST ?? '127.0.0.1',
      port: Number(process.env.PORT ?? (origin.port || (origin.protocol === 'https:' ? 443 : 80))),
      operations: { problem: (status, _code, message) => new PublishingError(status, message) },
      http: {
        prefix: '/', mount: '/api',
        notFound: { message: 'Release unavailable.' },
        problem: error => error instanceof PublishingError ? { status: error.status, body: { message: error.message } } : undefined,
      },
      mcp: {
        path: '/mcp', name: 'treeseed', version: '0.1.0', origin,
        problem: error => error instanceof PublishingError ? { message: error.message } : undefined,
      },
    };
  },
});
