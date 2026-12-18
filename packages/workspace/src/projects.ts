import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

type Query = Pick<PoolClient, 'query'>;
export type ProjectState = 'active' | 'archived';
export type ProjectRow = {
  id: string; title: string; summary: string; overview_markdown: string | null; tracker_url: string;
  team_id: string | null; state: ProjectState; revision: number;
};
export type ProjectFields = { title: string; summary: string; trackerUrl: string; teamId?: string | null; overviewMarkdown?: string | null };
export type ProjectPatch = Partial<ProjectFields> & { expectedRevision: number; state?: ProjectState };

export function normalizeProjectFields<Fields extends Partial<ProjectFields>>(input: Fields, invalid: (message: string) => Error) {
  const fields = { ...input };
  if (fields.title !== undefined) {
    fields.title = fields.title.trim();
    if (!fields.title) throw invalid('Enter a project name.');
  }
  if (fields.summary !== undefined) {
    fields.summary = fields.summary.trim();
    if (!fields.summary) throw invalid('Describe what the project delivers.');
  }
  if (fields.trackerUrl !== undefined) {
    const address = URL.parse(fields.trackerUrl);
    if (!address || address.protocol !== 'https:' || !address.hostname || address.username || address.password) {
      throw invalid('Enter an HTTPS project tracker address without credentials.');
    }
  }
  if (fields.overviewMarkdown !== undefined && !fields.overviewMarkdown?.trim()) fields.overviewMarkdown = null;
  return fields;
}

export const projectRecords = {
  async lock(db: Query, workspace: string, id: string) {
    const { rows: [row] } = await db.query<ProjectRow>(
      'SELECT * FROM progress_projects WHERE workspace_id = $1 AND id = $2 FOR UPDATE', [workspace, id]);
    return row;
  },
  async create(db: Query, workspace: string, fields: ProjectFields) {
    const { rows: [row] } = await db.query<ProjectRow>(`INSERT INTO progress_projects
      (id, workspace_id, title, summary, tracker_url, team_id, overview_markdown) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [`project_${randomUUID()}`, workspace, fields.title, fields.summary, fields.trackerUrl, fields.teamId ?? null, fields.overviewMarkdown ?? null]);
    return row;
  },
  async update(db: Query, workspace: string, current: ProjectRow, fields: Partial<ProjectFields>, state?: ProjectState) {
    const { rows: [row] } = await db.query<ProjectRow>(`UPDATE progress_projects
      SET title = $2, summary = $3, tracker_url = $4, team_id = $5, overview_markdown = $6, state = $7,
        revision = revision + 1 WHERE id = $1 AND workspace_id = $8 RETURNING *`,
    [current.id, fields.title ?? current.title, fields.summary ?? current.summary, fields.trackerUrl ?? current.tracker_url,
      fields.teamId === undefined ? current.team_id : fields.teamId,
      fields.overviewMarkdown === undefined ? current.overview_markdown : fields.overviewMarkdown, state ?? current.state, workspace]);
    return row;
  },
};
