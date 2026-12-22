import type { Pool } from 'pg';
import { parseArgs } from 'node:util';
import { defineCommands, definePlugin } from '../../sdk/src/sdk.ts';
import type {} from '../../runtime/src/database.ts';
import { installedWorkspace } from '../../workspace/src/workspaces.ts';
import type { TreeDxContentStorage } from './treedx-content-storage.ts';

type EditionContent = { id: string; document_id: string; content: string; markdown: string | null };
type Selection = { workspace: string; group: string | null; repository: string; after: string; limit: number; mode: 'stage' | 'verify' };

export async function backfillEditionContent(db: Pick<Pool, 'query'>, storage: TreeDxContentStorage, input: Selection) {
  if ((await installedWorkspace(db))?.id !== input.workspace) throw new Error('Choose the installed workspace for edition backfill.');
  const { rows } = await db.query<EditionContent>(`
    SELECT e.id, e.document_id, e.content::text,
      CASE WHEN jsonb_typeof(e.content->'bodyMarkdown')='string' THEN e.content->>'bodyMarkdown' END AS markdown
    FROM document_editions e JOIN documents d ON d.id=e.document_id
    WHERE d.workspace_id=$1 AND d.team_id IS NOT DISTINCT FROM $2::text
      AND e.id COLLATE "C" > $3::text COLLATE "C"
    ORDER BY e.id COLLATE "C" LIMIT $4`,
  [input.workspace, input.group, input.after, input.limit + 1]);

  const editions = rows.slice(0, input.limit);
  const store = input.mode === 'stage' ? storage.stage : storage.verifyStaged;
  const missing: string[] = [];
  for (const edition of editions) {
    const operation = JSON.stringify(['edition-content', input.workspace, input.group, edition.document_id, edition.id]);
    const files = [{ path: 'edition.json', bytes: Buffer.from(edition.content) }];
    if (edition.markdown !== null) files.push({ path: 'body.md', bytes: Buffer.from(edition.markdown) });
    if (!await store(input.repository, operation, files)) missing.push(edition.id);
  }
  return {
    checked: editions.length, missing, nextAfter: rows.length > input.limit ? editions.at(-1)!.id : null,
  };
}

function selection(args: readonly string[]): Selection {
  const { values } = parseArgs({ args, options: {
    workspace: { type: 'string' }, group: { type: 'string' }, repository: { type: 'string' },
    mode: { type: 'string', default: 'verify' }, after: { type: 'string', default: '' },
    limit: { type: 'string', default: '50' },
  } });
  const { workspace, group, repository, after, mode } = values;
  const limit = Number(values.limit);
  if (!workspace || !repository || (mode !== 'stage' && mode !== 'verify') || !Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new Error('Use --workspace <id> --repository <id> [--group <id>] [--mode stage|verify] [--after <edition>] [--limit 1..200].');
  }
  return { workspace, group: group ?? null, repository, mode, after, limit };
}

export default definePlugin({
  inject: ['publishingDatabase', 'treeDxContentStorage'],
  commandRequires: { 'treedx backfill-editions': ['publishingDatabase', 'treeDxContentStorage'] },
  commands: defineCommands(ctx => ({ db: ctx.publishingDatabase, storage: ctx.treeDxContentStorage }), {
    'treedx backfill-editions': ({ db, storage }) => async args => {
      const result = await backfillEditionContent(db, storage, selection(args));
      console.log(JSON.stringify(result));
      if (result.missing.length) process.exitCode = 1;
    },
  }),
});
