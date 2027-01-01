import type { Edition } from '../../knowledge/src/edition.ts';
import type { ReaderEvidence } from '../../knowledge/src/evidence-links.ts';
import { collectionPath } from './collection-proposal-contract.ts';

export type ReleaseArtifact = { name: string; path: string; mime: string; bytes: number; sha256: string };
export type ReleaseMedia = ReleaseArtifact & { revision: string };
export type PublicReleaseSnapshot = {
  title: string; manifest: Edition[]; markdown: string; artifactAt: string;
  publicEvidence: Record<string, Record<string, ReaderEvidence>>;
  media: ReleaseMedia[];
  artifacts: ReleaseArtifact[];
};
export type ReleaseReceipt = { id: string; slug: string; path: string };
export type ReleaseApprovalStatus = 'staged' | 'pending' | 'approved' | 'declined' | 'stale' | 'expired' | 'published';
export const releaseReviewPath = (collection: string, review: string) =>
  collectionPath(collection) + '/reviews/' + encodeURIComponent(review);
