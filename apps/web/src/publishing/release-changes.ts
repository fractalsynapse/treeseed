import { html } from 'hono/html';
import type { Context } from 'cordis';
import { collectionPath } from '../../../../packages/publication/src/collection-proposal-contract.ts';
import { releaseChangePath, releaseChangeReviewPath, type DispositionAction, type ReleaseImpact }
  from '../../../../packages/publication/src/collection-disposition-contract.ts';
import { publicReleasePath } from '../../../../packages/knowledge/src/publishing-references.ts';
import { PublishingError } from '../../../../packages/runtime/src/record-input.ts';
import { field, readForm, redirect, type BrowserOperation, type BrowserView } from './browser-input.ts';
import type { evidenceReader } from './evidence-reading.ts';

const choices = {
  erratum: { summary: 'Correction notice', approval: 'Approve the correction notice', name: 'Add a correction notice', review: 'Review the correction notice', confirm: 'Publish correction notice',
    description: 'Keep the original wording and attach a public correction.' },
  successor: { summary: 'Corrected release', approval: 'Approve the corrected release', name: 'Publish a corrected release', review: 'Review the corrected release', confirm: 'Publish corrected release',
    description: 'Make the prepared release current and link to it from this one.' },
  withdraw: { summary: 'Withdrawal', approval: 'Approve withdrawal', name: 'Withdraw release', review: 'Review withdrawal impact', confirm: 'Confirm withdrawal',
    description: 'Remove this release and its downloads from the public site.' },
};

const dispositionAction = (value: string | null): DispositionAction | undefined =>
  value === 'erratum' || value === 'successor' || value === 'withdraw' ? value : undefined;

function impactDetails(impact: ReleaseImpact, action: DispositionAction) {
  const effect = action === 'erratum' ? 'Readers will see a correction notice with the original text and downloads.' :
    action === 'successor' ? 'The corrected release becomes current. The original release stays readable and links to it.' :
      'Readers will lose access to this release, its files, and its saved links.';
  const current = action === 'withdraw' && impact.current ? 'The collection’s current link will close and the collection will leave public search.' :
    action === 'successor' ? 'The current link will open the corrected release.' :
      impact.currentAvailable ? 'The current link will stay available.' : 'The current link is already unavailable.';
  return html`<section class="panel" aria-label="Release impact">
    <dl class="release-impact">
      <div><dt>Affected release</dt><dd>${impact.title} · <a href="${impact.path}">Release ${impact.number}</a></dd></div>
      <div><dt>Public reader</dt><dd>${effect}</dd></div>
      <div><dt>Current collection link</dt><dd>${current}</dd></div>
      <div><dt>Other releases</dt><dd>${impact.otherAvailable ? `${impact.otherAvailable} other ${impact.otherAvailable === 1 ? 'release stays' : 'releases stay'} readable at ${impact.otherAvailable === 1 ? 'its exact link' : 'their exact links'}.` :
        'There are no other readable releases.'}</dd></div>
      <div><dt>In this release</dt><dd>${impact.books.map(book => book.title + ' · Edition ' + book.number).join(', ')}
        ${impact.sharedFiles ? html`<br>${impact.sharedFiles} shared ${impact.sharedFiles === 1 ? 'file' : 'files'}` : ''}</dd></div>
    </dl>
  </section>`;
}

type Setup = Awaited<ReturnType<Context['publishingReleaseDispositions']['choose']>>;

function changeOptions({ entry, impact, revision }: Setup, action?: DispositionAction, values?: { reason: string; notice: string }, error?: string) {
  const base = collectionPath(entry.id);
  const path = releaseChangePath(entry.id, impact.id);
  if (!impact.available) return html`<p>Release ${impact.number} has been withdrawn.</p><a href="${base}?tab=history">Back to release history</a>`;
  if (!action) return html`<p>${impact.title} · Release ${impact.number}</p>
    <div class="panel"><ul class="release-list release-change-options">${(['erratum', 'successor', 'withdraw'] as const).map(option => html`
      <li><div><strong>${choices[option].summary}</strong>
      <p class="secondary">${choices[option].description}</p></div>
      ${option === 'successor' && !impact.canSupersede ? html`<span class="secondary">Already has a corrected release</span>` :
        html`<a href="${path}?action=${option}" class="secondary-action${option === 'withdraw' ? ' withdraw-action' : ''}">${choices[option].name}</a>`}</li>`)}</ul></div>
    <p><a href="${base}?tab=history">Back to release history</a></p>`;
  return html`
    ${impactDetails(impact, action)}
    ${error ? html`<p role="alert">${error}</p>` : ''}
    ${action === 'successor' && (!revision || !impact.canSupersede) ?
      html`<section class="panel">${impact.canSupersede ?
        html`<p>Save the exact editions for the corrected release first.</p><a class="secondary-action" href="${base}">Build a release</a>` :
        html`<p>This release already has a corrected release.</p>`}</section>` :
      html`<form method="post" action="${path}" class="panel form">
        <input type="hidden" name="action" value="${action}">
        ${action === 'successor' ? html`<input type="hidden" name="proposalRevision" value="${revision}">` : ''}
        <label>Reason <span class="secondary">(private)</span><textarea rows="3" name="reason" maxlength="2000" required>${values?.reason ?? ''}</textarea></label>
        ${action === 'erratum' ? html`<label>Correction notice <span class="secondary">(public)</span>
          <textarea rows="4" name="notice" maxlength="3000" required>${values?.notice ?? ''}</textarea></label>` : ''}
        <button type="submit">Review change</button>
      </form>`}
    <a href="${path}">Back to release changes</a>`;
}

export function releaseChangeBrowser(view: BrowserView, reader: ReturnType<typeof evidenceReader>,
  service: Context['publishingReleaseDispositions'] | undefined): Record<string, BrowserOperation> {
  if (!service) return {};
  return {
    publishingReleaseChange: async ({ request, params, actor }) => {
      const setup = await service.choose(actor!, params.id!, params.release!);
      const action = dispositionAction(new URL(request.url).searchParams.get('action'));
      return view(action ? choices[action].review : 'What should readers see?', changeOptions(setup, action), actor, 200, {
        collectionPath: collectionPath(setup.entry.id),
      });
    },
    stagePublishingReleaseChange: async ({ request, params, actor }) => {
      const id = params.id!;
      const form = await readForm(request);
      const action = dispositionAction(field(form, 'action'));
      const reason = field(form, 'reason');
      const notice = field(form, 'notice');
      try {
        const review = await service.stageHuman(actor!, id, params.release!, { action, reason, notice,
          proposalRevision: Number(field(form, 'proposalRevision')) });
        return redirect(releaseChangeReviewPath(id, review), 303);
      } catch (error) {
        if (!(error instanceof PublishingError) || (error.status !== 422 && error.status !== 409)) throw error;
        const setup = await service.choose(actor!, id, params.release!);
        return view(action ? choices[action].review : 'What should readers see?', changeOptions(setup, action, { reason, notice }, error.message),
          actor, error.status, { collectionPath: collectionPath(id) });
      }
    },
    publishingReleaseChangeReview: async ({ params, actor }) => {
      const item = await service.browserReview(actor!, params.id!, params.review!);
      const base = collectionPath(item.entry.id);
      const path = releaseChangeReviewPath(item.entry.id, item.review);
      const original = releaseChangePath(item.entry.id, item.impact.id);
      const action = item.change.action;
      const outcome = {
        staged: '', pending: 'Awaiting a publisher’s approval.', approved: 'Approved. The agent can apply this exact change.',
        declined: 'The request was declined.', expired: 'This review expired. Start a new review.',
        stale: 'The release or its impact changed. Start a new review.', applied: {
          erratum: 'Correction notice published.', successor: 'Corrected release published.', withdraw: 'Release withdrawn.',
        }[action],
      }[item.status];
      const completed = item.receipt;
      const preview = item.preview;
      const publicPath = publicReleasePath(item.entry.slug, item.review);
      const content = html`
        ${item.requester ? html`<p>Requested by <strong>${item.requester}</strong></p>` : ''}
        ${outcome ? html`<p role="status">${outcome}</p>` : ''}
        ${completed ? html`${item.link ? html`<p><a href="${item.link}">${completed.successor ? 'Open the corrected release' : 'Read the public correction notice'}</a></p>` :
          completed.available ? html`<p>This release is now unavailable.</p>` : ''}
          <p><a href="${base}?tab=history">Back to release history</a></p>` : html`
          ${impactDetails(item.impact, action)}
          <section class="panel"><h2>Reason <span class="secondary">(private)</span></h2><p class="release-correction-notice">${item.change.reason}</p>
          ${item.change.action === 'erratum' ? html`<h2>Correction notice <span class="secondary">(public)</span></h2>
            <p class="release-correction-notice">${item.change.notice}</p>` : ''}</section>
          ${preview && item.status !== 'expired' ? html`
            ${preview.warnings.length ? html`<section class="panel" aria-label="Release warnings"><h2>Before publishing</h2>
              <ul>${preview.warnings.map(warning => html`<li>${warning}</li>`)}</ul></section>` : ''}
            ${await reader(preview.snapshot, { title: preview.snapshot.title, exact: publicPath, download: path + '/download', xml: path + '/download.xml' },
              undefined, { slug: item.entry.slug, id: item.review, previewPath: path })}` : ''}
          ${item.status === 'staged' || item.status === 'pending' ? html`<form method="post" action="${path}" class="editorial-actions">
            <input type="hidden" name="digest" value="${item.digest}">
            ${item.requester ? html`<button name="decision" value="approve" type="submit">Approve this exact change</button>
              <button name="decision" value="decline" class="secondary-action" type="submit">Decline</button>` :
              html`<button name="decision" value="confirm" type="submit" class="${action === 'withdraw' ? 'withdraw-action' : ''}">${choices[action].confirm}</button>`}
          </form>` : ''}
          <p><a href="${original}?action=${action}">${item.status === 'stale' || item.status === 'expired' ? 'Start a new review' : 'Back to release change'}</a></p>`}`;
      return view(item.requester ? choices[action].approval : choices[action].review, content, actor, 200, { collectionPath: base });
    },
    confirmPublishingReleaseChange: async ({ request, params, actor }) => {
      const form = await readForm(request);
      await service.confirm(actor!, params.id!, params.review!, field(form, 'digest'), field(form, 'decision'));
      return redirect(releaseChangeReviewPath(params.id!, params.review!), 303);
    },
  };
}
