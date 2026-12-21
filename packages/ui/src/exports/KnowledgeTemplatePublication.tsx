import { useState } from 'react';
import { formatArchiveTime } from './archive-time.ts';
import { useBrowserOperation } from '../account/useBrowserOperation.ts';

type Review = { previewId: string; privateSnapshotId: string; revision: number; proposedXmlUrl: string; sha256: string;
  counts: { kind: string; count: number }[] };
export function KnowledgeTemplatePublication({ csrf, stage, endpoint, revision, snapshot, asOf, publishedSnapshot, scopeLabel = 'Knowledge template', countLabels }: {
  csrf: string; stage: string; endpoint: string; revision: number; snapshot: string; asOf: string; publishedSnapshot?: string;
  scopeLabel?: string; countLabels?: [kind: string, label: string][];
}) {
  const [review, setReview] = useState<Review>();
  const [withdrawing, setWithdrawing] = useState(false);
  const { submit, busy, error } = useBrowserOperation(csrf);
  return <div className="template-publication">
    {error && <p role="alert">{error}</p>}
    {review ? <div className="export-columns with-side export-publication-review" aria-label="Confirm publication">
      <div className="export-stack">
        <div className="xml-banner xml-banner-warning">
          <strong>Publish Revision {review.revision}?</strong>
          <p>Visitors will be able to fetch this template without signing in.</p>
        </div>
        <section className="export-panel">
          <h2>Public address</h2>
          <code className="xml-address">{review.proposedXmlUrl}</code>
          <div className="export-actions">
            <button className="primary-action" disabled={busy} onClick={() => submit(endpoint, { state: 'published', expectedRevision: review.revision,
              snapshotId: review.privateSnapshotId, previewId: review.previewId, sha256: review.sha256 }, () => window.location.reload(), 'PUT')}>Publish Revision {review.revision}</button>
            <button className="secondary-action" onClick={() => setReview(undefined)}>Return to private preview</button>
          </div>
        </section>
      </div>
      <section className="export-panel">
        <h2>Snapshot</h2>
        <dl className="xml-facts">
          <div><dt>Scope</dt><dd>{scopeLabel}</dd></div>
          <div><dt>Snapshot</dt><dd>Revision {review.revision}</dd></div>
          <div><dt>Private cutoff</dt><dd><time dateTime={asOf}>{formatArchiveTime(asOf)}</time></dd></div>
          <div><dt>Format</dt><dd>XML</dd></div>
        </dl>
        <div className="xml-totals">
          <h3>Export totals</h3>
          <dl className="xml-facts">{(countLabels ?? review.counts.map(({ kind }) => [kind, kind])).map(([kind, label]) =>
            <div key={kind}><dt>{label}</dt><dd>{review.counts.find(row => row.kind === kind)?.count ?? 0}</dd></div>)}</dl>
        </div>
        <details className="xml-checksum"><summary>SHA-256 checksum</summary><code>{review.sha256}</code></details>
      </section>
    </div> : withdrawing && publishedSnapshot ? <section className="export-panel">
      <h2>Withdraw the public template?</h2><p>The public XML link and its earlier public snapshots become unavailable.</p>
      <div className="export-actions">
        <button className="primary-action" disabled={busy} onClick={() => submit(endpoint, { state: 'withdrawn', expectedRevision: revision,
          snapshotId: publishedSnapshot }, () => window.location.reload(), 'PUT')}>Withdraw template</button>
        <button className="secondary-action" onClick={() => setWithdrawing(false)}>Cancel</button>
      </div>
    </section> : <div className="export-actions">
      {publishedSnapshot ? <button className="secondary-action" onClick={() => setWithdrawing(true)}>Review withdrawal</button>
        : <button className="secondary-action" disabled={busy} onClick={() => submit(stage, { expectedRevision: revision, snapshotId: snapshot }, setReview)}>Review publication</button>}
    </div>}
  </div>;
}
