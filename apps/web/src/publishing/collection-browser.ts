import { html } from 'hono/html';
import { releaseReviewBody } from './release-review.ts';
import { releaseChangePath } from '../../../../packages/publication/src/collection-disposition-contract.ts';
import { releaseReviewPath } from '../../../../packages/publication/src/collection-release-contract.ts';
import { collectionPath } from '../../../../packages/publication/src/collection-proposal-contract.ts';
import { PublishingError, type PublishingCollections } from '../../../../packages/publication/src/collections.ts';
import type { WorkingGroups } from '../../../../packages/workspace/src/working-groups.ts';
import type { PublishingBooks } from '../../../../packages/knowledge/src/publishing-editions.ts';
import { field, readForm, redirect, type BrowserView, type BrowserOperation, type Fields } from './browser-input.ts';
import type { evidenceReader } from './evidence-reading.ts';

import type { BrowserAdapters } from './browser.ts';

function pins(form: Fields): string[] {
  const exact = field(form, 'editions');
  if (exact) return exact.split(',').filter(Boolean);
  const order = Object.keys(form).filter(name => name.startsWith('position-') && field(form, name))
    .map(name => ({ edition: name.slice('position-'.length), position: Number(field(form, name)) }));
  if (order.some(item => !Number.isInteger(item.position) || item.position < 1 || item.position > order.length) ||
    new Set(order.map(item => item.position)).size !== order.length) {
    throw new PublishingError(400, 'Number the selected editions in order starting at 1.');
  }
  return order.sort((first, second) => first.position - second.position).map(item => item.edition);
}


export function collectionBrowserOperations(view: BrowserView, releaseReader: ReturnType<typeof evidenceReader>,
  collectionService: PublishingCollections, groupService: WorkingGroups, bookService: PublishingBooks,
  { editorial, proposals, transfers, approvals, dispositions }: Partial<Pick<BrowserAdapters, 'editorial' | 'proposals' | 'transfers' | 'approvals' | 'dispositions'>>): Record<string, BrowserOperation> {
  return {
    createPublishingCollection: async ({ request, params, actor }) => {
      const form = await readForm(request);
      const id = await collectionService.createCollection(actor!, field(form, 'group'), field(form, 'title'), field(form, 'slug'));
      return redirect(`/work/collections/${id}`, 303);
    },
    publishingCollection: async ({ request, params, actor }) => {
      const collection = await collectionService.collection(actor!, params.id!);
      const role = (await groupService.groups(actor!)).find(group => group.id === collection.group_id)?.role;
      const canPublish = role === 'publisher';
      const canAssemble = role === 'editor' || canPublish;
      const historyTab = new URL(request.url).searchParams.get('tab') === 'history';
      const builder = Boolean(proposals && canAssemble && !historyTab);
      const history = builder ? [] : await collectionService.releaseHistory(actor!, collection.id);
      const imported = canPublish && !proposals ? await transfers?.collectionOrder(actor!, collection.group_id, collection.id) ?? [] : [];
      const path = collectionPath(collection.id);
      const waiting = builder && canPublish ? await approvals?.pending(actor!, collection.id) : undefined;
      const activity = builder ? undefined : await dispositions?.activity(actor!, collection.id, canPublish);
      const requested = activity?.filter(item => !item.applied) ?? [];
      return view(collection.title, html`
        ${requested.length ? html`<section class="panel" aria-label="Release change requests"><h2>Release change requests</h2>
          <ul class="record-list">${requested.map(item => {
            const index = history.findIndex(release => release.id === item.release_id);
            return html`<li><a href="${item.path}">Review ${item.name}’s ${{
              erratum: 'correction notice', successor: 'corrected release', withdraw: 'withdrawal',
            }[item.action]} request</a>${index < 0 ? '' : html`<span class="secondary">Release ${history.length - index}</span>`}</li>`;
          })}</ul></section>` : ''}
        ${waiting?.length ? html`<section class="panel" aria-label="Release approval requests"><h2>Release approval requests</h2>
          <ul class="record-list">${waiting.map(item => html`<li><a href="${item.path}">Review ${item.name}’s publish request</a></li>`)}</ul></section>` : ''}
        ${!proposals && canPublish ? html`<form method="post" action="${path}/preview" class="panel form">
          <h2>Order editions for this release</h2><p class="secondary">Set positions starting at 1. Leave unselected editions blank.</p>
          <div class="order-table">${(await bookService.groupEditions(actor!, collection.group_id)).map(edition =>
            html`<label>${edition.title} · Edition ${edition.number}
            <input name="position-${edition.id}" type="number" min="1" max="100" placeholder="Position" value="${imported.indexOf(edition.id) + 1 || ''}"></label>`)}
          </div><button type="submit">Preview release</button>
        </form>` : ''}
        ${builder ? '' : html`<section class="panel"><h2>Release history</h2>
          ${history.length ? html`<ul class="release-list">${history.map((release, index) => {
            const changes = activity?.filter(item => item.release_id === release.id && item.applied) ?? [];
            const flags = [changes.some(item => item.action === 'erratum') && 'Correction notice',
              changes.some(item => item.action === 'successor') && 'Has a corrected release'].filter(Boolean);
            return html`<li>
              <div>${release.withdrawn_at ? html`Release ${history.length - index} · Withdrawn` :
                html`<a href="/read/${collection.slug}/${release.id}">Release ${history.length - index}</a>`}
              ${flags.length ? html`<p class="secondary">${flags.join(' · ')}</p>` : ''}</div>
              <div class="editorial-actions">
              ${canPublish && changes.length ? html`<a href="${changes[0].path}">Review recorded change</a>` : ''}
              ${canPublish && !release.withdrawn_at ? dispositions ?
                html`<a class="secondary-action" href="${releaseChangePath(collection.id, release.id)}">Manage release</a>` :
                html`<form method="post" action="${path}/withdraw"><input type="hidden" name="release" value="${release.id}">
                  <button class="withdraw-action">Withdraw</button></form>` : ''}
              </div>
            </li>`;
          })}</ul>` : html`<p class="secondary">This collection has no published releases yet.</p>`}
        </section>`}`, actor, 200, {
          ...(builder && { builder: { collection: collection.id, canPublish } }),
          ...(proposals && canAssemble && { collectionPath: path, history: historyTab }),
        });
    },
    previewPublishingCollection: async ({ request, params, actor }) => {
      const id = params.id!;
      const form = await readForm(request);
      const revision = field(form, 'proposalRevision');
      if (revision && !/^[1-9][0-9]{0,9}$/.test(revision)) throw new PublishingError(400, 'Choose a saved proposal.');
      const release = await collectionService.stageRelease(actor!, id, revision ? [] : pins(form), revision ? Number(revision) : undefined);
      return view('Preview · ' + release.entry.title,
        await releaseReviewBody({ ...release, snapshot: release, status: 'staged' }, releaseReader, editorial), actor);
    },
    publishingReleaseReview: async ({ params, actor }) => {
      if (!approvals) throw new PublishingError(404, 'Release review unavailable.');
      const review = await approvals.browserReview(actor!, params.id!, params.review!);
      return view((review.requester ? 'Release approval · ' : 'Preview · ') + review.entry.title,
        await releaseReviewBody(review, releaseReader, editorial), actor);
    },
    changePublishingReleaseApproval: async ({ request, params, actor }) => {
      if (!approvals) throw new PublishingError(404, 'Release review unavailable.');
      const form = await readForm(request);
      await approvals.decide(actor!, params.id!, params.review!, field(form, 'digest'), field(form, 'decision'));
      return redirect(releaseReviewPath(params.id!, params.review!), 303);
    },
    publishPublishingCollection: async ({ request, params, actor }) => {
      const form = await readForm(request);
      const publication = await collectionService.publish(actor!, params.id!, field(form, 'review'), field(form, 'digest') || undefined);
      return redirect(`/read/${publication.slug}/${publication.id}`, 303);
    },
    withdrawPublishingCollection: async ({ request, params, actor }) => {
      const id = params.id!;
      const release = field(await readForm(request), 'release');
      if (dispositions) {
        await dispositions.choose(actor!, id, release);
        return redirect(releaseChangePath(id, release) + '?action=withdraw', 303);
      }
      await collectionService.withdraw(actor!, id, release);
      return redirect(`/work/collections/${id}`, 303);
    },
  };
}
