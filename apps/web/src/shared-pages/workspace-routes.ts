import { definePlugin } from '../../../../packages/sdk/src/sdk.ts';

export default definePlugin({
  catalogScoped: true,
  routes: [
    {id: 'home', entrypoint: './entry.astro'},
    {id: 'team', entrypoint: './group-documents.astro', components: ['workspaceLayout']},
    {id: 'admin-authority', entrypoint: './authority.astro', components: ['workspaceLayout']},
    {id: 'admin-publications', entrypoint: './publications.astro', components: ['workspaceLayout']},
    {id: 'publication-preview', entrypoint: './publication-preview.astro', components: ['workspaceLayout', 'publicationPreviewBody']},
    {id: 'agent-grants', entrypoint: './agent-grants.astro', components: ['workspaceLayout', 'noticeNavigation']},
    {id: 'admin-identity', entrypoint: './identity-connections.astro', components: ['workspaceLayout', 'signInSettings']},
    {id: 'admin-organization', entrypoint: './workspace-settings.astro', components: ['workspaceLayout', 'signInSettings']},
    {id: 'knowledge-xml-admin', entrypoint: './backups.astro', components: ['workspaceLayout', 'templateAdministration']},
    {id: 'admin-audit', entrypoint: './audit.astro', components: ['workspaceLayout', 'auditEvents']},
    {id: 'administration', entrypoint: './administration.astro', components: ['workspaceLayout']},
    {id: 'invitations', entrypoint: './invitations.astro', components: ['workspaceLayout', 'invitationNavigation']},
  ],
});
