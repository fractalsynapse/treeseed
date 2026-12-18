import { useState, type ReactNode } from 'react';
import type { PublicationListEntry, PublishedRecord } from './models.ts';
import { useBrowserOperation } from '../account/useBrowserOperation.ts';
import { CopyText } from '../public/CopyCitation.tsx';
import { formatArchiveDate as membershipDate, formatArchiveTime as membershipDeadline } from '../exports/archive-time.ts';
import { publicationAddress, publicEditionLabel } from './labels.ts';

type SourceChoice = { source: { kind: string; versionId?: string }; label: string; slug: string };

export function PublicationSourceForm({ csrf, endpoint, previewLink, choices, pinned, sourceKind, root, publicPaths, nextPath, sourceTypes, sourcePrompt, addressHelp, publicViewHelp }: {
  csrf: string; endpoint: string; previewLink: string; choices: SourceChoice[]; pinned?: boolean;
  sourceKind: string; root: string; publicPaths: Record<string, string>; nextPath?: string;
  sourceTypes: { id: string; label: string }[]; sourcePrompt: string; addressHelp: string; publicViewHelp: string;
}) {
  const [selected, setSelected] = useState(choices.length ? 0 : -1);
  const [slug, setSlug] = useState(choices[0]?.slug ?? '');
  const request = useBrowserOperation(csrf);
  const choice = choices[selected];
  const kind = choice?.source.kind ?? sourceKind;
  const address = choice && slug && publicPaths[kind].replace('slug-placeholder', encodeURIComponent(slug))
    .replace('version-placeholder', encodeURIComponent(choice.source.versionId ?? ''));
  return <div className="publication-select">
    <section className="publication-review" aria-labelledby="publication-source">
      <h2 id="publication-source">Choose what to preview</h2>
      <form className="publication-form" onSubmit={(event) => {
          event.preventDefault();
          if (!choice) return;
          void request.submit<{ id: string }>(endpoint, { source: choice.source, slug },
            (value) => window.location.assign(previewLink.replace('preview-placeholder', value.id)));
      }}>
        <div className="source-fields"><label>Source type<select value={kind} onChange={(event) => {
          window.location.assign(`${root}?${new URLSearchParams({ source: event.target.value })}`);
        }}>{sourceTypes.map(type => <option key={type.id} value={type.id}>{type.label}</option>)}</select></label>
        {choices.length === 0 && <p>No eligible source is available here.</p>}
        {choices.length > 0 && <label>Exact source
          <select required disabled={choices.length === 0} value={selected < 0 ? '' : String(selected)} onChange={(event) => {
            const index = event.target.value === '' ? -1 : Number(event.target.value);
            setSelected(index);
            setSlug(choices[index]?.slug ?? '');
          }}>
            {!pinned && <option value="">{sourcePrompt}</option>}
            {choices.map((choice, index) => <option value={index} key={index}>{choice.label}</option>)}
          </select></label>}</div>
        {choices.length > 0 && <><label>Public address suffix
          <input required value={slug} onChange={(event) => setSlug(event.target.value)}
            pattern="[a-z0-9]+(?:-[a-z0-9]+)*" maxLength={96} autoComplete="off" aria-describedby="public-address-help" />
        </label>
        <p id="public-address-help">{addressHelp}</p></>}
        <div className="publication-actions">
          {choices.length > 0 && <button type="submit" className="primary-action editorial-button" disabled={request.busy || !choice}>Create preview</button>}
          <a href={root}>Back to publications</a>
        </div>
        {nextPath && <a href={nextPath}>More sources</a>}
        {request.error && <p role="alert">{request.error}</p>}
      </form>
    </section>
    <aside className="publication-review">
      <h2>Public address</h2>
      <p>{publicViewHelp}</p>
      {address && <p className="reviewed-address">{address}</p>}
    </aside>
  </div>;
}

export function PublishedConfirmation({ record, externalOrigin, unnumberedLabel }: { record: PublishedRecord; externalOrigin?: string; unnumberedLabel: string }) {
  const { edition } = record;
  const address = publicationAddress(edition.editionPath, externalOrigin);
  const number = publicEditionLabel(edition.editionNumber);
  return <section className="preview-status ready" aria-label="Publication confirmed">
    <div><h2 role="status">{`${number ?? unnumberedLabel} published`}</h2>
      <p>Published <time dateTime={edition.publishedAt}>{membershipDate(edition.publishedAt)}</time> · Anyone with the link can read and cite it.</p></div>
    <div className="publication-actions">
      <a className="primary-action editorial-button" href={address} aria-label={externalOrigin ? 'Open public edition' : undefined}>
        {externalOrigin ? 'Open public edition →' : <>Open public edition <span aria-hidden="true">→</span></>}
      </a>
      <CopyText text={address} resolveLocalPath={!externalOrigin} label="Copy public link" confirmation="Public link copied." className="copy-citation" />
    </div>
  </section>;
}

type ReviewedSource = { label: string; path: string | null; address: string };

export function PreviewRecovery({ title, message, fresh, source, blocker, announce }: {
  title: string; message: string; fresh: string; source: ReviewedSource; blocker: string; announce?: boolean;
}) {
  return <>
    <section className="preview-status waiting preview-review-required" aria-label={title}>
      <div><h2>{title}</h2><p role={announce ? 'alert' : undefined}>{message}</p></div>
      <a className="primary-action editorial-button" href={fresh}>Create fresh preview <span aria-hidden="true">→</span></a>
    </section>
    <section className="publication-review" aria-label="Preview source">
      <h2>Preview source</h2>
      <dl className="record-facts">
        <div><dt>Source</dt><dd>{source.path ? <a href={source.path}>{source.label}</a> : source.label}</dd></div>
        <div><dt>Audience</dt><dd>Public</dd></div>
        <div><dt>Blocker</dt><dd>{blocker}</dd></div>
        <div><dt>Reviewed address</dt><dd><span>{source.address}</span></dd></div>
      </dl>
    </section>
  </>;
}

export function PublishConfirmation({ csrf, endpoint, digest, fresh, renewed, readyTitle, reviewMessage, publishLabel, reviewedSource, children }: {
  csrf: string; endpoint: string; digest: string; fresh: string;
  renewed?: boolean; readyTitle: string; reviewMessage: string; publishLabel: string; reviewedSource: ReviewedSource; children?: ReactNode;
}) {
  const request = useBrowserOperation(csrf);
  if (request.failureStatus === 409) {
    const reason = request.failureDetails?.publicationReviewReason;
    const expired = reason === 'preview_expired';
    const changed = reason === 'projection_changed';
    const next = new URL(fresh, window.location.origin);
    if (changed) next.searchParams.set('review', 'projection');
    return <PreviewRecovery title={expired ? 'This preview expired' : changed ? 'Public content changed since review' : 'Review a fresh preview'}
      message={changed ? 'The public view changed. Review a fresh projection before publishing.' : request.error}
      fresh={next.pathname + next.search} source={reviewedSource}
      blocker={expired ? 'Preview deadline passed' : changed ? 'Public relationships changed' : 'Fresh review required'} announce />;
  }
  return <>
    <section className="preview-status ready" aria-label="Ready to publish">
      <div><h2>{renewed ? 'Fresh preview ready' : readyTitle}</h2>
        <p>{reviewMessage}</p></div>
      <form className="publication-form" onSubmit={(event) => {
        event.preventDefault();
        void request.submit<PublishedRecord>(endpoint, { digest }, () => window.location.reload());
      }}>
        <button type="submit" className="primary-action editorial-button" disabled={request.busy}>{publishLabel}</button>
        {request.error && <p role="alert">{request.error}</p>}
      </form>
    </section>
    {children}
  </>;
}

export function WithdrawPublication({ record, csrf, endpoint, root, keepPath, earlier, official, externalOrigin }: {
  record: PublicationListEntry; csrf: string; endpoint: string; root: string; keepPath: string;
  externalOrigin?: string;
  earlier?: { label: string; path: string }; official?: { label: string; path: string; heading: string };
}) {
  const request = useBrowserOperation(csrf);
  const [reason, setReason] = useState('');
  const { edition } = record;
  const title = [edition.title, publicEditionLabel(edition.editionNumber)].filter(Boolean).join(' · ');
  const document = record.source.kind === 'document';
  const current = record.publicSeriesState === 'current';
  return <div className="withdraw-review">
    <section className="publication-review withdrawal-effect" aria-label="Effect on access">
      <h2>Effect on access</h2>
      <dl className="publication-facts">
        <div><dt>Exact public link</dt><dd>Becomes unavailable<span className="withdrawn-address">{publicationAddress(edition.editionPath, externalOrigin)}</span></dd></div>
        {document && <div><dt>Current book address</dt><dd>{current ? 'Becomes unavailable until another edition is published' : 'Unaffected by this withdrawal'}</dd></div>}
        <div><dt>Public library and new exports</dt><dd>{document ? 'Exclude this edition' : 'Remove references to this publication'}</dd></div>
        {earlier && <div><dt>{earlier.label}</dt><dd><a href={earlier.path}>Available by its exact link</a></dd></div>}
        {official && <div><dt>{official.heading}</dt><dd><a href={official.path}>{official.label}</a></dd></div>}
      </dl>
    </section>
    <section className="publication-review withdrawal-form-panel" aria-label="Review withdrawal">
      <h2>Withdraw {title}?</h2>
      <p>Published <time dateTime={edition.publishedAt}>{externalOrigin ? membershipDate(edition.publishedAt) : membershipDeadline(edition.publishedAt)}</time></p>
      <form className="publication-form" onSubmit={(event) => {
        event.preventDefault();
        void request.submit<{ id: string }>(endpoint, { versionId: edition.versionId, reason }, (receipt) => {
          window.location.assign(`${root}?${new URLSearchParams({ withdrawn: receipt.id })}`);
        });
      }}>
        <label>Reason recorded for withdrawal
          <textarea rows={3} required maxLength={8000} value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>
        <div className="publication-actions">
          <button type="submit" className="withdraw-action" disabled={request.busy || !reason.trim()}>Withdraw public edition</button>
          <a href={keepPath}>Keep edition published</a>
        </div>
        {request.error && <p role="alert">{request.error}</p>}
      </form>
    </section>
  </div>;
}
