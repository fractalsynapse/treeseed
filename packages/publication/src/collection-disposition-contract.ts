import { PublishingError } from '../../runtime/src/record-input.ts';
import { collectionPath } from './collection-proposal-contract.ts';
import type { PublicReleaseSnapshot, ReleaseReceipt } from './collection-release-contract.ts';

export type DispositionAction = 'erratum' | 'successor' | 'withdraw';
export type DispositionInput =
  | { action: 'erratum'; reason: string; notice: string }
  | { action: 'successor'; reason: string; proposalRevision: number }
  | { action: 'withdraw'; reason: string };

export type ReleaseImpact = {
  id: string; title: string; number: number; path: string; available: boolean; current: boolean; currentAvailable: boolean;
  otherAvailable: number; canSupersede: boolean; books: { id: string; title: string; number: number }[]; sharedFiles: number;
};

export type DispositionReceipt = {
  action: DispositionAction; release: string; available: boolean; successor?: ReleaseReceipt;
};
export type DispositionStatus = 'staged' | 'pending' | 'approved' | 'declined' | 'expired' | 'stale' | 'applied';
export type PublicCollectionCorrections = {
  errata: { notice: string; publishedAt: string }[];
  successor?: { id: string; available: boolean; path?: string };
};

export const releaseChangePath = (collection: string, release: string) =>
  collectionPath(collection) + '/releases/' + encodeURIComponent(release) + '/change';
export const releaseChangeReviewPath = (collection: string, review: string) =>
  collectionPath(collection) + '/changes/' + encodeURIComponent(review);

export function dispositionInput(value: unknown): DispositionInput {
  const input = value as Partial<DispositionInput> | null;
  const reason = typeof input?.reason === 'string' ? input.reason.trim() : '';
  if (!reason || reason.length > 2000) throw new PublishingError(422, 'Enter a reason of up to 2,000 characters.');
  switch (input?.action) {
    case 'erratum': {
      const notice = typeof input.notice === 'string' ? input.notice.trim() : '';
      if (!notice || notice.length > 3000) throw new PublishingError(422, 'Enter a public correction notice of up to 3,000 characters.');
      return { action: input.action, reason, notice };
    }
    case 'successor':
      if (!Number.isSafeInteger(input.proposalRevision) || input.proposalRevision! < 1) {
        throw new PublishingError(422, 'Save a collection proposal before previewing the corrected release.');
      }
      return { action: input.action, reason, proposalRevision: input.proposalRevision! };
    case 'withdraw':
      return { action: input.action, reason };
    default:
      throw new PublishingError(422, 'Choose how to update the release.');
  }
}

export const dispositionEditions = (manifest: PublicReleaseSnapshot['manifest']) =>
  manifest.map(({ id, title, number }) => ({ id, title, number }));
