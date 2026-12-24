import { definePlugin } from '../../sdk/src/sdk.ts';
import { openDocumentVersions } from './treedx-document-version-service.ts';
import { treeDxEditionContent } from './edition-content.ts';
import { treeDxBindingSchema, treeDxBindingValue } from './treedx-binding.ts';
import type {} from './document-versions.ts';
import type {} from './treedx-content-storage.ts';


export default definePlugin({
  provides: ['publishingDocumentVersions'],
  inject: ['treeDxContentStorage'],
  migrations: ['./../../../config/postgres/migrations/014_treedx_edition_content.sql'],
  configSchema: treeDxBindingSchema('repository'),
  apply(ctx, value) {
    const repository = treeDxBindingValue('repository', value);
    ctx.provide('publishingDocumentVersions', openDocumentVersions(treeDxEditionContent(ctx.treeDxContentStorage, () => repository)));
  },
});
