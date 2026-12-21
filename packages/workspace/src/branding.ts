import { createHash } from 'node:crypto';
import sharp from 'sharp';
import type { PoolClient } from 'pg';

import type { BrandSlot, WorkspaceBranding } from './branding-contract.ts';
export { brandSlots, type BrandSlot, type WorkspaceBranding } from './branding-contract.ts';
type Query = Pick<PoolClient, 'query'>;
type AssetTable = 'publishing_brand_assets' | 'organization_brand_assets';
export const brandDigest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export async function normalizePng(bytes: Buffer, invalid: () => Error) {
  if (bytes.length <= 1_048_576) try {
    const image = sharp(bytes, { limitInputPixels: 2048 ** 2, failOn: 'warning' });
    const { format, width, height } = await image.metadata();
    if (format === 'png' && width && height && width <= 2048 && height <= 2048) return await image.png().toBuffer();
  } catch { /* Leave the currently saved image intact. */ }
  throw invalid();
}

export function workspaceBrandAssets(table: AssetTable) {
  return {
    async list(db: Query, workspace: string, path: (slot: BrandSlot, digest: string) => string) {
      const { rows } = await db.query<{ asset: BrandSlot; digest: string }>(
        `SELECT asset,digest FROM ${table} WHERE workspace_id=$1 AND digest IS NOT NULL`, [workspace]);
      return Object.fromEntries(rows.map(({ asset, digest }) => [asset + 'Path', path(asset, digest)])) as WorkspaceBranding;
    },
    async read(db: Query, workspace: string, asset: BrandSlot, digest: string) {
      const { rows: [saved] } = await db.query<{ image: Buffer }>(
        `SELECT image FROM ${table} WHERE workspace_id=$1 AND asset=$2 AND digest=$3`, [workspace, asset, digest]);
      return saved && new Response(new Uint8Array(saved.image), {
        headers: { 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff' },
      });
    },
    async treatment(db: Query, workspace: string, asset: BrandSlot, digest: string) {
      const { rows: [saved] } = await db.query<{ brightness: number; contrast: number }>(
        `SELECT brightness, contrast FROM ${table} WHERE workspace_id=$1 AND asset=$2 AND digest=$3
          AND brightness IS NOT NULL AND contrast IS NOT NULL`, [workspace, asset, digest]);
      return saved;
    },
    async write(db: Query, workspace: string, asset: BrandSlot, bytes: Buffer | undefined, invalid: () => Error) {
      if (!bytes) {
        const result = await db.query(`UPDATE ${table} SET digest=NULL,image=NULL,brightness=NULL,contrast=NULL
          WHERE workspace_id=$1 AND asset=$2 AND image IS NOT NULL`, [workspace, asset]);
        return result.rowCount ? { digest: null } : undefined;
      }
      const image = await normalizePng(bytes, invalid);
      const digest = brandDigest(image);
      await db.query(`INSERT INTO ${table} (workspace_id,asset,digest,image) VALUES ($1,$2,$3,$4)
        ON CONFLICT (workspace_id,asset) DO UPDATE SET digest=EXCLUDED.digest,image=EXCLUDED.image,brightness=NULL,contrast=NULL`,
      [workspace, asset, digest, image]);
      return { digest };
    },
  };
}


export async function changeWorkspaceBrand<Revision extends { revision: number }, View>(
  expectedRevision: number, policy: {
    lock(): Promise<Revision>;
    stale(revision: number): Error;
    write(current: Revision): Promise<{ digest: string | null } | undefined | false>;
    changed(current: Revision, digest: string | null): Promise<Revision>;
    project(current: Revision): Promise<View>;
  },
) {
  const current = await policy.lock();
  if (current.revision !== expectedRevision) throw policy.stale(current.revision);
  const saved = await policy.write(current);
  return policy.project(saved ? await policy.changed(current, saved.digest) : current);
}
