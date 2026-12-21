import type { Pool } from 'pg';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import { workspaceSignInPresentation, type SignInChoice, type SignInProviderChoice } from '../../access/src/sign-in-presentation.ts';
import type { BrandSlot } from './branding-contract.ts';
import { workspaceReaderOrigin, type WorkspaceRecord } from './workspaces.ts';

export type WorkspacePresentation = Awaited<ReturnType<typeof readWorkspacePresentation>> & {
  websiteLinks?: Record<string, string>;
};

export async function readWorkspacePresentation(data: Pick<PublishingDataAccess, 'workspaces' | 'identityConnections'>,
  db: Pick<Pool, 'query'>, workspace: string, policy: {
    brandPath(slot: BrandSlot, digest: string): string;
    primary: SignInChoice;
    brokers: Readonly<Record<string, SignInProviderChoice>>;
  },
) {
  const [branding, signIn] = await Promise.all([
    data.workspaces.brandAssets.list(db, workspace, policy.brandPath),
    workspaceSignInPresentation(data, db, workspace, policy.primary, policy.brokers),
  ]);
  return { ...(Object.keys(branding).length ? { branding } : {}), ...signIn };
}

export function projectWorkspacePresentation(workspace: WorkspaceRecord, config: {
  origin: URL; externalReaderOrigin?: URL; websiteLinks?: Record<string, string>;
}, presentation: Partial<WorkspacePresentation>, unavailable: () => Error) {
  const publicRecordOrigin = workspaceReaderOrigin(workspace.public_reader_mode, config.origin, config.externalReaderOrigin);
  if (!publicRecordOrigin) throw unavailable();
  return {
    profile: { name: workspace.name, appOrigin: config.origin.origin, publicReaderMode: workspace.public_reader_mode,
      publicRecordOrigin, ...presentation,
      ...(workspace.public_reader_mode === 'external' && config.websiteLinks && Object.keys(config.websiteLinks).length
        ? { websiteLinks: config.websiteLinks } : {}) },
    revision: workspace.revision,
    externalReaderOrigin: config.externalReaderOrigin?.origin ?? null,
  };
}
