import type { Pool } from 'pg';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import type { PageErrors } from '../../workspace/src/paging.ts';
import type { DocumentVersions } from './documents.ts';

type Edition = { number: number; parent_version_id: string | null };

export async function pageEditionHistory<Entry extends Edition, Summary>(
  db: Pool, workspaces: PublishingDataAccess['workspaces'], versions: DocumentVersions,
  scope: { id: string; kind: string; workspaceId: string }, documentId: string, limit: number, cursor: string | undefined,
  policy: { read(): Promise<{ entries: Entry[]; project(entry: Entry): Summary }>; pageErrors: PageErrors },
) {
  const { entries, project } = await policy.read();
  const codec = await workspaces.workspaceCursor<{ number: number }>(db, scope.workspaceId,
    JSON.stringify([scope.id, scope.kind, scope.workspaceId, documentId, limit, 'versions']), policy.pageErrors);
  const after = cursor ? codec.decode(cursor).number : Infinity;
  const { items, nextNumber } = versions.pageDocumentVersions(entries, limit, after);
  return { items: items.map(project), nextCursor: nextNumber === undefined ? null : codec.encode({ number: nextNumber }) };
}

export function compareExactEditions<Entry extends Pick<Edition, 'parent_version_id'>, Projection>(
  versions: DocumentVersions, candidate: string, base: string | undefined,
  policy: { exact(id: string): Entry | undefined; project(entry: Entry): Projection; unavailable(): Error },
) {
  const comparison = versions.readVersionComparison(policy.exact, candidate, base);
  if (!comparison) throw policy.unavailable();
  return { baseVersion: comparison.base ? policy.project(comparison.base) : null,
    candidateVersion: policy.project(comparison.candidate) };
}
