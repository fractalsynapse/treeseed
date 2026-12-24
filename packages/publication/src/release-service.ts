import { definePlugin } from '../../sdk/src/sdk.ts';
import { confirmRelease, findPublicRelease, findRelease, findReleaseFromReview, findReview, listReleases,
  lockReleases, pageReleaseHistory, readReviewState, reviewRelease, projectedReview, publicationAddressConflict, publicationTime, releaseExpiry, saveRelease,
  saveReview, stageReleaseReview, withdrawRelease, readPublishedMarkdown, readReleaseTimeline } from './releases.ts';

export const releaseService = {
  confirmRelease, findPublicRelease, findRelease, findReleaseFromReview, findReview, listReleases,
  lockReleases, pageReleaseHistory, readReviewState, reviewRelease, projectedReview, publicationAddressConflict, publicationTime, releaseExpiry, saveRelease,
  saveReview, stageReleaseReview, withdrawRelease, readPublishedMarkdown, readReleaseTimeline,
  async openedRelease<Row extends Record<string, unknown>>(row: Row): Promise<Row> {
    const { payload_location, ...rest } = row;
    if (payload_location) throw new Error('The configured provider cannot read committed TreeDX release content.');
    return rest as unknown as Row;
  },
  async retainArchivedRelease(_db: Parameters<typeof findRelease>[0], _id: string): Promise<void> {},
};

export type ReleaseService = typeof releaseService;

declare module 'cordis' {
  interface Context {
    publishingReleaseService: ReleaseService;
  }
}

export default definePlugin({
  provides: ['publishingReleaseService'],
  defaultProvider: true,
  apply(context) {
    context.provide('publishingReleaseService', releaseService);
  },
});
