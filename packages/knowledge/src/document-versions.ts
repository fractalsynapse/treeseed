import { documentVersions, type DocumentVersions } from './documents.ts';
import { definePlugin } from '../../sdk/src/sdk.ts';

declare module 'cordis' {
  interface Context {
    publishingDocumentVersions: DocumentVersions;
  }
}

export default definePlugin({
  provides: ['publishingDocumentVersions'],
  defaultProvider: true,
  apply(ctx) {
    ctx.provide('publishingDocumentVersions', documentVersions);
  },
});
