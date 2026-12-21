import { definePlugin } from '../../sdk/src/sdk.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import type { ProjectRow } from './projects.ts';
import type { ProjectFilters, ProjectReadPolicy } from './project-reader.ts';
import type { ProjectPolicy } from './project-workflow.ts';
import type {} from './project-operations.ts';

type Principal = Actor & { workspaceId: string; teamIds: string[]; capabilities: string[] };
const missing = () => new PublishingError(404, 'Project unavailable.');
const invalid = (message: string) => new PublishingError(422, message);
const conflict = (message: string) => new PublishingError(409, message);

export default definePlugin({
  catalogScoped: true,
  defaultProvider: true,
  provides: ['workspaceProjectPolicy'],
  inject: ['publishingWorkingGroups'],
  apply(ctx) {
    const groups = ctx.publishingWorkingGroups;
    const managers = async (actor: Principal) => new Set((await groups.groups(actor)).filter(group => group.role !== 'reader').map(group => group.id));
    function view(row: ProjectRow, canManage: boolean) {
      return { id: row.id, title: row.title, summary: row.summary, path: '/work/projects/' + encodeURIComponent(row.id),
        trackerUrl: row.tracker_url, overviewMarkdown: row.overview_markdown ?? null, teamId: row.team_id,
        state: row.state, revision: row.revision, canManage, canReport: false };
    }
    type View = ReturnType<typeof view>;
    const read: ProjectReadPolicy<Principal, ProjectFilters, ProjectRow, View, { project: View }> = {
      async select(actor) {
        const teams = new Set(actor.teamIds);
        const editable = await managers(actor);
        const project = (row: ProjectRow) => view(row, actor.administrator || Boolean(row.team_id && editable.has(row.team_id)));
        return { narrow: async rows => rows.filter(row => actor.administrator || Boolean(row.team_id && teams.has(row.team_id))),
          scope: [[...teams].sort()], fields: { canCreate: actor.administrator || editable.size > 0 },
          project, item: row => ({ project: project(row) }) };
      },
    };
    const project = async (_db: unknown, actor: Principal, row: ProjectRow) =>
      view(row, actor.administrator || Boolean(row.team_id && (await managers(actor)).has(row.team_id)));
    const write: ProjectPolicy<Principal, View> = {
      authorizeManager(actor) { if (!actor.capabilities.includes('projects:manage')) throw missing(); },
      async authorizeTeam(db, actor, team) { await groups.requireRole(db, actor, team, 'editor'); },
      async authorizeCurrent(db, actor, current) {
        if (current?.team_id) await groups.requireRole(db, actor, current.team_id, 'editor');
        else if (!actor.administrator) throw missing();
      },
      project, updatedView: project, async replay(db, actor, result) {
        if (result.teamId) await groups.requireRole(db, actor, result.teamId, 'editor');
        else if (!actor.administrator) throw missing();
        return result;
      },
      changed: async () => {}, invalid, conflict, unavailable: missing, idempotencyConflict: conflict,
    };
    ctx.provide('workspaceProjectPolicy', { read, write, errors: { invalid, missing, unavailable: missing,
      invalidCursor: () => new PublishingError(400, 'This project link does not match the current filters.') } } as unknown as typeof ctx.workspaceProjectPolicy);
  },
});
