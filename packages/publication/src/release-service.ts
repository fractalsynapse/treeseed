import { definePlugin } from '../../sdk/src/sdk.ts';
import { confirmRelease, findPublicRelease, findRelease, findReleaseFromReview, findReview, listReleases,
  lockReleases, pageReleaseHistory, readReviewState, reviewRelease, projectedReview, publicationAddressConflict, publicationTime, releaseExpiry, saveRelease,
  saveReview, stageReleaseReview, withdrawRelease } from './releases.ts';

export const releaseService = {
  confirmRelease, findPublicRelease, findRelease, findReleaseFromReview, findReview, listReleases,
  lockReleases, pageReleaseHistory, readReviewState, reviewRelease, projectedReview, publicationAddressConflict, publicationTime, releaseExpiry, saveRelease,
  saveReview, stageReleaseReview, withdrawRelease,
};

export type ReleaseService = typeof releaseService;

declare module 'cordis' {
  interface Context {
    publishingReleaseService: ReleaseService;
  }
}

export default definePlugin({
  provides: ['publishingReleaseService'],
  apply(context) {
    context.provide('publishingReleaseService', releaseService);
  },
});
