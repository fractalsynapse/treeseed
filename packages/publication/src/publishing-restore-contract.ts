import type { PoolClient } from 'pg';
import { PublishingError } from '../../runtime/src/record-input.ts';
import { publishingOrigin } from '../../runtime/src/config.ts';

export const restoreApprovalPath = (review: string) => '/work/transfers/restore/' + encodeURIComponent(review);
export const byteChunk = 256 * 1024;
export type RestoreMode = 'recovery' | 'test-copy';
export type ArchiveFile = { archive: string; sha256: string; bytes: number; cutoff: string; profile: 'current_edition' | 'historical_knowledge' };
export type RestoreDestination = { id: string; name: string; origin: string; empty: boolean };
export type RestoreResult = { snapshot: string; archive: ArchiveFile; mode: RestoreMode; destination: RestoreDestination; counts: Record<string, number> };

export function checkedMode(mode: string): RestoreMode {
  if (mode !== 'recovery' && mode !== 'test-copy') throw new PublishingError(422, 'Choose Recovery or Test copy.');
  return mode;
}

export async function restoreDestination(db: Pick<PoolClient,'query'>): Promise<RestoreDestination> {
  const { rows: [row] } = await db.query<{ id: string; name: string; empty: boolean }>(`
    SELECT i.restore_destination AS id,w.name,NOT EXISTS (
      SELECT 1 FROM tree_groups UNION ALL SELECT 1 FROM documents
      UNION ALL SELECT 1 FROM tree_collections UNION ALL SELECT 1 FROM publications
      UNION ALL SELECT 1 FROM publishing_restored_ownership
    ) AS empty FROM installation_workspace i JOIN workspaces w ON w.id=i.workspace_id WHERE i.singleton`);
  if (!row) throw new PublishingError(404, 'Restore destination unavailable.');
  return { ...row, origin: publishingOrigin().origin };
}

export function requireDestination(target: RestoreDestination, expected: Pick<RestoreDestination,'id'|'origin'>) {
  if (target.id !== expected.id || target.origin !== expected.origin) throw new PublishingError(409, 'The restore destination changed.');
  if (!target.empty) throw new PublishingError(409, 'Restore requires an empty TreeSeed installation.');
}
