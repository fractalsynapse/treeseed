import { definePlugin } from '../../../../packages/sdk/src/sdk.ts';

export default definePlugin({
  catalogs: { sitemap: '../../specs/sitemap.yaml', openapi: '../../../api/specs/openapi.yaml', mcp: '../../../mcp/specs/mcp.yaml' },
});
