import type { PoolClient } from 'pg';
import { namedChoice, namedChoices, type ChoiceQuery } from './named-choices.ts';
import type { PageErrors } from './paging.ts';
import { projectRecords, type ProjectRow, type ProjectState } from './projects.ts';

type Query = Pick<PoolClient, 'query'>;
type Actor = { workspaceId: string; id: string };
export type ProjectSelection = { state?: ProjectState | 'all'; id?: string; detail?: boolean };
export type ProjectFilters = ChoiceQuery & { state?: ProjectState | 'all' };
export type ProjectReadErrors = PageErrors & { invalid(message: string): Error; missing(): Error };

async function rows(db: Query, workspace: string, selection: ProjectSelection): Promise<ProjectRow[]> {
  const result = await db.query<ProjectRow>(`SELECT id, title, summary,
      CASE WHEN $4::boolean THEN overview_markdown END AS overview_markdown, tracker_url, team_id, state, revision
    FROM progress_projects WHERE workspace_id = $1 AND ($2::text IS NULL OR id = $2)
      AND ($3::text = 'all' OR state = $3)`,
  [workspace, selection.id ?? null, selection.state ?? 'active', selection.detail ?? false]);
  return result.rows;
}

export type ProjectReadPolicy<A, Input, Row, Result, Item> = {
  select(actor: A, input: Input): Promise<{
    narrow(projects: ProjectRow[]): Promise<Row[]>;
    scope: unknown[];
    group?(row: Row): string | undefined;
    fields?: object;
    project(row: Row): Result;
    item(row: Row): Item;
  }>;
};

export function workspaceProjectReader<A extends Actor, Input extends ProjectFilters = ProjectFilters,
  Row extends ProjectRow = ProjectRow, Result = Row, Item = Result>(db: Query, errors: ProjectReadErrors,
  extension?: ProjectReadPolicy<A, Input, Row, Result, Item>) {
  return {
    async page(actor: A, input: Input) {
      const selection = await extension?.select(actor, input);
      const page = await namedChoices<Result | Item | ProjectRow>(db, actor, input,
        ['projects', input.state ?? 'active', ...(selection?.scope ?? [])], undefined, async () => {
          const projects = await rows(db, actor.workspaceId, { state: input.state });
          if (!selection) return projects.map(row => namedChoice(row.id, row.title, row));
          return (await selection.narrow(projects)).map(row => namedChoice(row.id, row.title, selection.item(row), selection.group?.(row)));
        }, errors);
      return { ...page, ...selection?.fields };
    },
    async detail(actor: A, id: string, input: Input) {
      const selection = await extension?.select(actor, input);
      const projects = await rows(db, actor.workspaceId, { id, state: 'all', detail: true });
      if (!selection) {
        if (!projects[0]) throw errors.missing();
        return projects[0];
      }
      const [project] = await selection.narrow(projects);
      if (!project) throw errors.missing();
      return selection.project(project);
    },
  };
}

export const workspaceProjectReads = { rows, lock: projectRecords.lock, directory: workspaceProjectReader };
