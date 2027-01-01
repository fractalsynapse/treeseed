import { html } from 'hono/html';
import type { Context } from 'cordis';
import { editorialPath, editorialStatus } from '../../../../packages/knowledge/src/editorial-contract.ts';
import { publicReleasePath } from '../../../../packages/knowledge/src/publishing-references.ts';
import { collectionPath } from '../../../../packages/publication/src/collection-proposal-contract.ts';
import { releaseReviewPath, type PublicReleaseSnapshot, type ReleaseApprovalStatus, type ReleaseReceipt }
  from '../../../../packages/publication/src/collection-release-contract.ts';
import type { Collection } from '../../../../packages/publication/src/collections.ts';
import type { evidenceReader } from './evidence-reading.ts';

type Preview = {
  entry: Collection; snapshot: PublicReleaseSnapshot; digest: string; warnings: string[]; reviewId: string;
  status: ReleaseApprovalStatus; requester?: string; release?: ReleaseReceipt;
};

export async function releaseReviewBody(view: Preview, reader: ReturnType<typeof evidenceReader>, editorial?: Context['publishingEditorial']) {
  const { entry, reviewId, status, snapshot, requester, digest } = view;
  const back = collectionPath(entry.id);
  const review = releaseReviewPath(entry.id, reviewId);
  const exact = publicReleasePath(entry.slug, reviewId);
  const live = status === 'published';
  const base = live ? exact : review;
  const expired = status === 'expired';
  const statuses = await editorial?.status(snapshot.manifest.map(edition => edition.id));
  const notice = {
    staged: '', pending: 'Awaiting a publisher’s approval.',
    approved: 'Approved. The agent can publish this exact release.',
    declined: 'This request was declined.',
    stale: 'The collection changed. Stage a fresh preview to continue.',
    expired: 'This preview expired. Stage a fresh preview to continue.',
    published: 'This release has been published.',
  }[status];

  return html`
    <div class="release-review-summary">
      <p><a href="${back}">Back to collection proposal</a></p>
      <p>Anyone with the public link can read this release after publication.</p>
      ${requester ? html`<p>Requested by <strong>${requester}</strong></p>` : ''}
      ${notice ? html`<p role="status">${notice}${view.release ? html` <a href="${view.release.path}">Open published release</a>` : ''}</p>` : ''}
    </div>
    ${view.warnings.length ? html`<section class="panel proposal-validation" aria-label="Release warnings"><h2>Before publishing</h2>
      <ul>${view.warnings.map(warning => html`<li>${warning}</li>`)}</ul></section>` : ''}
    ${statuses ? html`<section class="panel" aria-label="Editorial status"><h2>Editorial status</h2>
      <ul class="record-list">${snapshot.manifest.map(edition => html`<li>
        <a href="${editorialPath(edition.book_id, edition.id)}">${edition.title} · Edition ${edition.number}</a>
        <span class="secondary">${editorialStatus(statuses.get(edition.id))}</span>
      </li>`)}</ul></section>` : ''}
    ${expired ? '' : await reader(snapshot, { title: snapshot.title, exact, download: base + '/download', xml: base + '/download.xml' },
      undefined, { slug: entry.slug, id: reviewId, ...(live ? {} : { previewPath: review }) })}
    ${requester && status === 'pending' ? html`<form method="post" action="${review}" class="editorial-actions">
      <input type="hidden" name="digest" value="${digest}">
      <button name="decision" value="approve" type="submit">Approve this exact release</button>
      <button name="decision" value="decline" type="submit" class="secondary-action">Decline</button>
    </form>` : ''}
    ${!requester && status === 'staged' ? html`<form method="post" action="${back}/publish" class="editorial-actions">
      <input type="hidden" name="review" value="${reviewId}"><input type="hidden" name="digest" value="${digest}">
      <button type="submit">Publish this release</button>
      <a href="${review}">Reopen this preview</a>
    </form>` : ''}`;
}
