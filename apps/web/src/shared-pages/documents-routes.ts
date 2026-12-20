import { definePlugin } from '../../../../packages/sdk/src/sdk.ts';

export default definePlugin({
  catalogScoped: true,
  webComponents: { documentEditor: '../../../../packages/ui/src/authoring/DefaultDocumentEditor.astro' },
  routes: [
    {id: 'document-revision', entrypoint: './document-draft.astro', components: ['workspaceLayout', 'documentEditor', 'documentHandoff']},
    {id: 'knowledge', entrypoint: './document-library.astro', components: ['workspaceLayout']},
    {id: 'knowledge-xml', entrypoint: './xml-exports.astro', components: ['workspaceLayout']},
    {id: 'document-version', entrypoint: './private-document.astro', components: ['workspaceLayout', 'documentPresentation', 'editionChanges', 'historyCandidate']},
    {id: 'document', entrypoint: './private-document.astro', components: ['workspaceLayout', 'documentPresentation', 'editionChanges', 'historyCandidate']},
    {id: 'document-new', entrypoint: './document-draft.astro', components: ['workspaceLayout', 'documentEditor', 'documentHandoff']},
  ],
});
