import type { Pool, PoolClient } from 'pg';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import type { Json } from '../../runtime/src/digest.ts';
import { brandDigest, changeWorkspaceBrand, type BrandSlot } from './branding.ts';
import { normalizeOrganizationName, type PublicReaderMode, type WorkspaceRecord } from './workspaces.ts';

type Query = Pick<Pool, 'query'>;
type Data = Pick<PublishingDataAccess, 'workspaces' | 'commitIntent'>;
type Actor = { id: string; workspaceId: string };
export type WorkspaceSettingsInput = { name: string; publicReaderMode: PublicReaderMode; expectedRevision: number };

export type WorkspaceAdministrationPolicy<Principal extends Actor, Settings extends Json, Public> = {
  externalReaderOrigin?: URL;
  authorize(actor: Principal, workspaceId: string): void;
  project(db: Query, workspace: WorkspaceRecord): Promise<Settings>;
  publicProfile(db: Query, workspace: WorkspaceRecord): Promise<Public>;
  settingsSaved(db: PoolClient, actor: Principal, workspace: WorkspaceRecord): Promise<void>;
  brandChanged(db: PoolClient, actor: Principal, workspace: WorkspaceRecord, asset: BrandSlot, digest: string | null): Promise<void>;
  unavailable(): Error;
  missingInstallation(): Error;
  invalid(message: string): Error;
  conflict(message: string, revision?: number): Error;
  idempotencyConflict(message: string): Error;
};

export function workspaceAdministration<Principal extends Actor, Settings extends Json, Public>(
  data: Data, pool: Pool, policy: WorkspaceAdministrationPolicy<Principal, Settings, Public>,
) {
  async function installation(db: Query) {
    const workspace = await data.workspaces.installedWorkspace(db);
    if (!workspace) throw policy.missingInstallation();
    return workspace;
  }
  function authorize(actor: Principal) {
    return async (db: PoolClient) => policy.authorize(actor, (await installation(db)).id);
  }

  return {
    async publicProfile() { return policy.publicProfile(pool, await installation(pool)); },
    async read(actor: Principal) {
      const workspace = await installation(pool);
      policy.authorize(actor, workspace.id);
      return policy.project(pool, workspace);
    },
    save(actor: Principal, input: WorkspaceSettingsInput, key: string) {
      const { publicReaderMode, expectedRevision } = input;
      const name = normalizeOrganizationName(input.name);
      return data.commitIntent(pool, {
        workspaceId: actor.workspaceId, actorId: actor.id, operationId: 'saveOrganizationSettings',
        targetId: actor.workspaceId, idempotencyKey: key, normalizedInput: { name, publicReaderMode, expectedRevision },
      }, {
        authorize: authorize(actor),
        async execute(db) {
          const saved = await data.workspaces.saveWorkspaceSettings(db, actor.workspaceId, input, policy.externalReaderOrigin, {
            invalid: policy.invalid,
            conflict: () => policy.conflict('Organization settings changed. Review the current settings and try again.'),
          });
          await policy.settingsSaved(db, actor, saved);
          return policy.project(db, saved);
        },
      }, policy.idempotencyConflict);
    },
    async readBrand(asset: BrandSlot, digest: string) {
      const workspace = await installation(pool);
      const response = await data.workspaces.brandAssets.read(pool, workspace.id, asset, digest);
      if (!response) throw policy.unavailable();
      return response;
    },
    changeBrand(actor: Principal, asset: BrandSlot, revision: number, key: string, bytes?: Buffer) {
      return data.commitIntent(pool, {
        workspaceId: actor.workspaceId, actorId: actor.id, operationId: bytes ? 'saveOrganizationBrandAsset' : 'removeOrganizationBrandAsset',
        targetId: asset, idempotencyKey: key, normalizedInput: { revision, digest: bytes ? brandDigest(bytes) : null },
      }, {
        authorize: authorize(actor),
        execute: db => changeWorkspaceBrand(revision, {
          async lock() {
            const workspace = await data.workspaces.readWorkspace(db, actor.workspaceId, true);
            if (!workspace) throw policy.unavailable();
            return workspace;
          },
          stale: current => policy.conflict('Organization settings changed. Review the current settings.', current),
          write: workspace => data.workspaces.brandAssets.write(db, workspace.id, asset, bytes,
            () => policy.invalid('Choose a readable PNG up to 2048 pixels per side.')),
          async changed(workspace, digest) {
            const saved = await data.workspaces.advanceWorkspaceRevision(db, workspace.id);
            await policy.brandChanged(db, actor, saved, asset, digest);
            return saved;
          },
          project: workspace => policy.project(db, workspace),
        }),
      }, policy.idempotencyConflict);
    },
  };
}
