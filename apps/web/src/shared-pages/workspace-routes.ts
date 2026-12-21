import { definePlugin } from '../../../../packages/sdk/src/sdk.ts';

export default definePlugin({
  catalogScoped: true,
  webComponents: { signInSettings: './SignInSettingsPanel.astro' },
  routes: [
    {id: 'workspace', forOperation: 'getWorkHome', pattern: '/work', entrypoint: './workspace-home.astro', components: ['workspaceLayout', 'homeParticipation', 'homeSecondaryPanel']},
    {id: 'search', forOperation: 'search', pattern: '/work/search', entrypoint: './workspace-search.astro', components: ['workspaceLayout']},
    {id: 'notices', forOperation: 'listNotices', pattern: '/work/account/notices', entrypoint: './notices.astro', components: ['workspaceLayout', 'noticeNavigation']},
    {id: 'account', forOperation: 'getSession', pattern: '/work/account', entrypoint: './account.astro', components: ['workspaceLayout', 'noticeNavigation', 'accountSections']},
    {id: 'home', entrypoint: './entry.astro'},
    {id: 'team', entrypoint: './group-documents.astro', components: ['workspaceLayout']},
    {id: 'admin-authority', entrypoint: './authority.astro', components: ['workspaceLayout']},
    {id: 'admin-publications', entrypoint: './publications.astro', components: ['workspaceLayout']},
    {id: 'publication-preview', entrypoint: './publication-preview.astro', components: ['workspaceLayout', 'publicationPreviewBody']},
    {id: 'agent-grants', entrypoint: './agent-grants.astro', components: ['workspaceLayout', 'noticeNavigation']},
    {id: 'admin-identity-recovery', forOperation: 'getIdentityRecoveryCase', entrypoint: './identity-recovery-review.astro', components: ['workspaceLayout']},
    {id: 'admin-identity', entrypoint: './identity-connections.astro', components: ['workspaceLayout', 'signInSettings']},
    {id: 'admin-organization', entrypoint: './workspace-settings.astro', components: ['workspaceLayout', 'signInSettings']},
    {id: 'knowledge-xml-admin', entrypoint: './backups.astro', components: ['workspaceLayout', 'templateAdministration']},
    {id: 'admin-audit', entrypoint: './audit.astro', components: ['workspaceLayout', 'auditEvents']},
    {id: 'administration', entrypoint: './administration.astro', components: ['workspaceLayout']},
    {id: 'invitations', entrypoint: './invitations.astro', components: ['workspaceLayout', 'invitationNavigation']},
  ],
});
