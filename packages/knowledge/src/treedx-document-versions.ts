import { definePlugin } from '../../sdk/src/sdk.ts';
import { openDocumentVersions } from './treedx-document-version-service.ts';
import { treeDxEditionContent } from './edition-content.ts';
import type {} from './document-versions.ts';
import type {} from './treedx-content-storage.ts';


export default definePlugin({
  provides: ['publishingDocumentVersions'],
  inject: ['treeDxContentStorage'],
  migrations: ['./../../../config/postgres/migrations/014_treedx_edition_content.sql'],
  configSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['repository'],
    properties: { repository: { type: 'string', minLength: 1 } },
  },
  apply(ctx, value) {
    const { repository } = value as { repository: string };
    ctx.provide('publishingDocumentVersions', openDocumentVersions(treeDxEditionContent(ctx.treeDxContentStorage, () => repository)));
  },
});
