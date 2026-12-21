import type { Pool } from 'pg';
import { definePlugin } from '../../sdk/src/sdk.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { PublishingError } from '../../runtime/src/record-input.ts';
import { publishingOrigin } from '../../runtime/src/config.ts';
import { changeWorkspaceBrand, workspaceBrandAssets, type BrandSlot } from './branding.ts';
import { standaloneWorkspaceId } from './working-groups.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';

const assets = workspaceBrandAssets('publishing_brand_assets');
const assetPath = (slot: BrandSlot, digest: string) => `/branding/${slot}/${digest}`;

function publishingBranding(pool: Pool) {
  async function profile(db: Pick<Pool, 'query'> = pool) {
    const { rows: [record] } = await db.query<{ revision: number }>('SELECT revision FROM publishing_brand_revision');
    return { revision: record!.revision,
      profile: { name: 'TreeSeed', appOrigin: publishingOrigin().origin, branding: await assets.list(db, standaloneWorkspaceId, assetPath) } };
  }

  async function save(actor: Actor, asset: BrandSlot, revision: number, bytes?: Buffer) {
    if (!actor.administrator) throw new PublishingError(403, 'Only the installation administrator can update branding.');
    return inTransaction(pool, db => changeWorkspaceBrand(revision, {
      async lock() {
        const { rows: [record] } = await db.query<{ revision: number }>('SELECT revision FROM publishing_brand_revision FOR UPDATE');
        return record!;
      },
      stale: () => new PublishingError(409, 'Branding changed. Review the current settings.'),
      write: () => assets.write(db, standaloneWorkspaceId, asset, bytes,
        () => new PublishingError(422, 'Choose a readable PNG up to 2048 pixels per side.')),
      async changed() {
        await db.query('UPDATE publishing_brand_revision SET revision=revision+1');
        return { revision: revision + 1 };
      },
      project: () => profile(db),
    }));
  }

  return { profile, save, read: (slot: BrandSlot, digest: string) => assets.read(pool, standaloneWorkspaceId, slot, digest) };
}

declare module 'cordis' { interface Context { publishingBranding: ReturnType<typeof publishingBranding>; } }

export default definePlugin({
  catalogScoped: true,
  provides: ['publishingBranding'],
  inject: ['publishingDatabase'],
  migrations: ['./../../../config/postgres/migrations/004_publishing_branding.sql'],
  apply(ctx) { ctx.provide('publishingBranding', publishingBranding(ctx.publishingDatabase)); },
  requestContext(ctx) {
    const { profile } = ctx.publishingBranding;
    return async () => ({ publishingBrandProfile: profile });
  },
});
