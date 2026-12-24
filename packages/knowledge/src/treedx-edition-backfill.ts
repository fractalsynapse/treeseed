import type { Pool } from 'pg';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { parseArgs } from 'node:util';
import { defineCommands, definePlugin } from '../../sdk/src/sdk.ts';
import type {} from '../../runtime/src/database.ts';
import { installedWorkspace } from '../../workspace/src/workspaces.ts';
import type { ContentPointer, TreeDxContentStorage } from './treedx-content-storage.ts';
import { editionFiles, editionStageIntent } from './edition-content.ts';

type EditionContent = { id: string; document_id: string; content: string; markdown: string | null; content_location: ContentPointer | null };
type Selection = { workspace: string; group: string | null; repository: string; after: string; limit: number; mode: 'stage' | 'verify' | 'cutover' | 'reverse' };

export async function backfillEditionContent(db: Pick<Pool, 'query'>, storage: TreeDxContentStorage, input: Selection) {
  if (input.mode === 'cutover' || input.mode === 'reverse') throw new Error('Use an explicit maintenance transaction for cutover or reverse transfer.');
  return editionPage(db, storage, input);
}

async function editionPage(db: Pick<Pool, 'query'>, storage: TreeDxContentStorage, input: Selection) {
  if ((await installedWorkspace(db))?.id !== input.workspace) throw new Error('Choose the installed workspace for edition backfill.');
  const { rows } = await db.query<EditionContent>(`
    SELECT e.id, e.document_id, e.content::text, to_jsonb(e)->'content_location' AS content_location,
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
    const operation = editionStageIntent({ workspace_id: input.workspace, team_id: input.group }, edition.document_id, edition.id);
    if (edition.content_location) {
      if (edition.content_location.repositoryId !== input.repository) throw new Error('The edition has a committed pointer in a different repository.');
      const bytes = await storage.read(edition.content_location);
      if (input.mode === 'reverse') await db.query('UPDATE document_editions SET content=$2::jsonb, content_location=NULL WHERE id=$1',
        [edition.id, bytes.toString('utf8')]);
      continue;
    }
    if (input.mode === 'reverse') continue;
    const files = editionFiles(edition.content, edition.markdown);
    const pointers = await store(input.repository, operation, files);
    if (!pointers) {
      missing.push(edition.id);
      continue;
    }
    if (input.mode === 'cutover') {
      const pointer = pointers.find(item => item.path === 'edition.json');
      if (!pointer) throw new Error('Verified edition content has no exact TreeDX pointer.');
      await db.query("UPDATE document_editions SET content=content-'bodyMarkdown', content_location=$2 WHERE id=$1", [edition.id, pointer]);
    }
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
  if (!workspace || !repository || (mode !== 'stage' && mode !== 'verify' && mode !== 'cutover' && mode !== 'reverse') || !Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new Error('Use --workspace <id> --repository <id> [--group <id>] [--mode stage|verify|cutover|reverse] [--after <edition>] [--limit 1..200].');
  }
  return { workspace, group: group ?? null, repository, mode, after, limit };
}

export default definePlugin({
  inject: ['publishingDatabase', 'treeDxContentStorage'],
  commandRequires: { 'treedx backfill-editions': ['publishingDatabase', 'treeDxContentStorage'] },
  commands: defineCommands(ctx => ({ db: ctx.publishingDatabase, storage: ctx.treeDxContentStorage }), {
    'treedx backfill-editions': ({ db, storage }) => async args => {
      const input = selection(args);
      const result = input.mode === 'cutover' || input.mode === 'reverse'
        ? await inTransaction(db, async tx => {
          await tx.query('LOCK TABLE document_editions IN SHARE ROW EXCLUSIVE MODE');
          const page = await editionPage(tx, storage, input);
          if (page.missing.length) throw new Error('Cutover page has unverified editions: ' + page.missing.join(', '));
          return page;
        })
        : await backfillEditionContent(db, storage, input);
      console.log(JSON.stringify(result));
      if (result.missing.length) process.exitCode = 1;
    },
  }),
});
