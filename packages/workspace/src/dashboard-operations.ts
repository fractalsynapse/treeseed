import type { Context } from 'cordis';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { standaloneWorkspaceId } from './working-groups.ts';
import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import { documentDraftTasks } from '../../knowledge/src/draft-tasks.ts';

type Task = { path: string };
type Draft = ReturnType<Parameters<typeof documentDraftTasks>[2]>[number];

async function defaultDrafts(ctx: Context, actor: Actor): Promise<WorkspaceDashboard<Task>> {
  const teams = (await ctx.publishingWorkingGroups.groups(actor))
    .filter(group => group.role === 'editor' || group.role === 'publisher').map(group => group.id);
  if (!teams.length) return {};
  const versions = ctx.publishingDocumentVersions;
  const rows = await versions.readEditionRows<{ id: string; team_id: string }, Omit<Draft, 'effectiveAt'>>(
    ctx.publishingDatabase, { workspaceId: standaloneWorkspaceId, teams }, new Date());
  const editable = new Set(teams);
  const index = versions.indexDocumentVersions(rows, {
    allowBook: book => editable.has(book.team_id),
    projectEdition: row => ({ ...row.edition, effectiveAt: row.effective_at ? new Date(row.effective_at) : null }),
  });
  return { drafts: [actor.id, index.books.values(), index.history,
    (id, version) => `/work/books/${encodeURIComponent(id)}?edition=${encodeURIComponent(version)}`] };
}

export type WorkspaceDashboard<T extends Task> = {
  beforeDrafts?: readonly T[];
  drafts?: Parameters<typeof documentDraftTasks>;
  entry?: { path: string; field: string };
};

export function workspaceDashboard<T extends Task>(selection: WorkspaceDashboard<T> = {}) {
  const drafts = selection.drafts ? documentDraftTasks(...selection.drafts) : [];
  const tasks = [...(selection.beforeDrafts ?? []), ...drafts];
  return { tasks, resumePath: tasks[0]?.path ?? null,
    ...(selection.entry && { [selection.entry.field]: selection.entry.path }) };
}

declare module 'cordis' {
  interface Context {
    workspaceDashboardPolicy: { unavailable(): Error; sources(actor: Actor): Promise<WorkspaceDashboard<Task>> };
  }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingDatabase', 'publishingDocumentVersions', 'publishingWorkingGroups'],
  operations: defineOperations<Actor>()(ctx => ctx, {
    getWorkHome: ctx => participantOperation(
      () => ctx.get('workspaceDashboardPolicy')?.unavailable() ?? new PublishingError(404, 'Workspace unavailable.'),
      async (_input, actor) => {
        const policy = ctx.get('workspaceDashboardPolicy');
        return workspaceDashboard(await (policy ? policy.sources(actor) : defaultDrafts(ctx, actor)));
      }),
  }),
});
