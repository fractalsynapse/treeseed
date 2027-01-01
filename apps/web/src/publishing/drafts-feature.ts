import { definePlugin } from '../../../../packages/sdk/src/sdk.ts';
import { publishingPageOperations } from './browser-plugin.ts';
import type {} from '../../../../packages/knowledge/src/publishing-drafts.ts';

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingBrowser', 'publishingDrafts'],
  routes: [
    {id: 'new-book-draft', pattern: '/work/drafts', entrypoint: './../pages/create-book-draft.astro'},
    {id: 'book-draft', pattern: '/work/drafts/[draft]', entrypoint: './../pages/book-draft.astro'},
    {id: 'book-draft-preview', pattern: '/work/drafts/[draft]/preview', entrypoint: './../pages/book-draft-preview.astro'},
  ],
  operations: publishingPageOperations(
    ['createPublishingDraft', 'publishingDraft', 'changePublishingDraft', 'publishingDraftPreview'],
    ctx => ({ drafts: ctx.publishingDrafts, evidence: ctx.get('publishingEvidence') }),
  ),
});
