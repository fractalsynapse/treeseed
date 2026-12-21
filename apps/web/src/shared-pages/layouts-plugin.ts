import { definePlugin } from '../../../../packages/sdk/src/sdk.ts';

export default definePlugin({
  defaultComponentProvider: true,
  webComponents: {
    workspaceLayout: './DefaultWorkspaceLayout.astro',
    projectLayout: './DefaultWorkspaceLayout.astro',
    authLayout: './DefaultPublicLayout.astro',
    publicLayout: './DefaultPublicLayout.astro',
    publicPageFrame: './DefaultPageFrame.astro',
    documentPresentation: './DefaultDocumentPresentation.astro',
    editionChanges: './DefaultEditionChanges.astro',
    publicationPreviewBody: './DefaultPublicationPreview.astro',
    auditEvents: './DefaultAuditEvents.astro',
    publicBrand: './OptionalPanel.astro',
    accountSections: './OptionalPanel.astro',
    noticeNavigation: './OptionalPanel.astro',
    invitationNavigation: './OptionalPanel.astro',
    homeParticipation: './OptionalPanel.astro',
    homeSecondaryPanel: './OptionalPanel.astro',
    historyCandidate: './OptionalPanel.astro',
    documentHandoff: './OptionalPanel.astro',
    projectRelated: './OptionalPanel.astro',
    projectReporting: './OptionalPanel.astro',
    templateAdministration: './OptionalPanel.astro',
  },
});
