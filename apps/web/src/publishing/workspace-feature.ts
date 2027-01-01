import type { Context } from 'cordis';
import { definePlugin, type NativeRoute } from '../../../../packages/sdk/src/sdk.ts';
import { publishingPageOperations, publishingNativeHandlers } from './browser-plugin.ts';
import { standaloneWorkspaceId } from '../../../../packages/workspace/src/working-groups.ts';
import type {} from '../../../../packages/runtime/src/data-access.ts';

const native: NativeRoute[] = [
  {id: 'publishing-sign-in', path: '/auth/sign-in', method: 'GET', forOperation: 'workspace' },
  {id: 'publishing-identity-callback', path: '/auth/identity/callback', method: 'GET', forOperation: 'workspace' },
  {id: 'publishing-auth-callback', path: '/auth/callback', method: 'GET', forOperation: 'workspace' },
  {id: 'publishing-sign-out', path: '/auth/sign-out', method: 'POST', forOperation: 'workspace' },
];
const workspaceAdapters = (ctx: Context) => ({
  transfers: ctx.publishingTransfers,
  references: ctx.get('publishingResearchReferences'),
  drafts: ctx.get('publishingDrafts'),
  evidence: ctx.get('publishingEvidence'),
  editorial: ctx.get('publishingEditorial'),
  proposals: Boolean(ctx.get('publishingCollectionProposals')),
  approvals: ctx.get('publishingCollectionApprovals'),
  dispositions: ctx.get('publishingReleaseDispositions'),
  signIn: ctx.workspaceSignIn,
  knowledgePage: ctx.treeseedProfile.routes.some(route => route.id === 'publishing-knowledge'),
  agentAccess: ctx.get('publishingAgentAccess'),
  access: ctx.get('publishingAccess'),
});

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingBrowser', 'publishingTransfers', 'workspaceSignIn'],
  prepareRequires: ['publishingDataAccess'],
  async prepare(transaction, ctx) {
    const name = 'TreeSeed';
    await ctx.publishingDataAccess.workspaces.prepareInstalledWorkspace(transaction, { name, initial: { id: standaloneWorkspaceId, name } });
  },
  routes: [
    {id: 'workspace', fallback: true, forOperation: 'workspace', pattern: '/work', entrypoint: './../pages/workspace.astro'},
    {id: 'publishing-group', pattern: '/work/groups/[group]', entrypoint: './../pages/publishing-group.astro'},
    {id: 'publishing-agent-access', pattern: '/work/groups/[group]/agent-access', entrypoint: './../pages/change-publishing-agent-access.astro'},
    {id: 'create-publishing-group', pattern: '/work/groups', entrypoint: './../pages/create-publishing-group.astro'},
    {id: 'set-publishing-group-member', pattern: '/work/groups/[group]/members', entrypoint: './../pages/set-publishing-group-member.astro'},
    {id: 'publishing-editorial-review', pattern: '/work/books/[book]/review', entrypoint: './../pages/publishing-editorial-review.astro'},
    {id: 'publishing-book', pattern: '/work/books/[book]', entrypoint: './../pages/publishing-book.astro'},
    {id: 'save-publishing-edition', pattern: '/work/books', entrypoint: './../pages/save-publishing-edition.astro'},
    {id: 'publishing-collection', pattern: '/work/collections/[id]', entrypoint: './../pages/publishing-collection.astro'},
    {id: 'create-publishing-collection', pattern: '/work/collections', entrypoint: './../pages/create-publishing-collection.astro'},
    {id: 'publishing-release-review', pattern: '/work/collections/[id]/reviews/[review]', entrypoint: './../pages/publishing-release-review.astro'},
    {id: 'publishing-release-change', pattern: '/work/collections/[id]/releases/[release]/change', entrypoint: './../pages/publishing-release-change.astro'},
    {id: 'publishing-release-change-review', pattern: '/work/collections/[id]/changes/[review]', entrypoint: './../pages/publishing-release-change.astro'},
    {id: 'preview-publishing-collection', pattern: '/work/collections/[id]/preview', entrypoint: './../pages/preview-publishing-collection.astro'},
    {id: 'publish-publishing-collection', pattern: '/work/collections/[id]/publish', entrypoint: './../pages/publish-publishing-collection.astro'},
    {id: 'withdraw-publishing-collection', pattern: '/work/collections/[id]/withdraw', entrypoint: './../pages/withdraw-publishing-collection.astro'},
  ],
  operations: publishingPageOperations(['workspace', 'publishingGroup', 'changePublishingAgentAccess', 'createPublishingGroup', 'setPublishingGroupMember', 'publishingBook', 'publishingEditorialReview', 'changePublishingEditorialReview', 'savePublishingEdition', 'publishingCollection', 'createPublishingCollection', 'previewPublishingCollection', 'publishingReleaseReview', 'changePublishingReleaseApproval', 'publishingReleaseChange', 'stagePublishingReleaseChange', 'publishingReleaseChangeReview', 'confirmPublishingReleaseChange', 'publishPublishingCollection', 'withdrawPublishingCollection'], workspaceAdapters),
  native,
  nativeHandlers: publishingNativeHandlers(native, workspaceAdapters),
});
