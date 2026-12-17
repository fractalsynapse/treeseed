import { documentVersions, type DocumentVersions } from './documents.ts';
import { definePlugin } from '../../sdk/src/sdk.ts';

declare module 'cordis' {
  interface Context {
    publishingDocumentVersions: DocumentVersions;
  }
}

export default definePlugin({
  mount(ctx) {
    ctx.provide('publishingDocumentVersions', documentVersions);
  },
});
