import { html } from 'hono/html';
import type { Context } from 'cordis';
import type { Actor } from '../../../../packages/access/src/publishing-identity.ts';
import type { BrowserView } from './browser-input.ts';

export const preservationDate = (date: string | Date) => new Intl.DateTimeFormat('en', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC',
}).format(new Date(date)) + ' UTC';

export function archiveCoverage(counts: Record<string, number>) {
  return html`<ul class="record-list">${[['Working groups','workingGroups'],['Books','books'],['Editions','editions'],
    ['Published releases','releases'],['Sources','sources'],['Files','files'],['Drafts','drafts'],['Saved references','references']]
    .filter(([, key]) => counts[key!] !== undefined).map(([name,key]) => html`<li><span>${name}</span><strong>${counts[key!]}</strong></li>`)}</ul>`;
}

export async function restoreApprovalView(service: Context['publishingPreservation'], actor: Actor, review: string, view: BrowserView) {
  const item = await service.browserReview(actor, review);
  const mode = item.mode === 'test-copy' ? 'Private test copy' : 'Recovery';
  const status = { pending: 'Awaiting your decision.', approved: 'Approved. The agent can restore this exact archive.',
    declined: 'This request was declined.', expired: 'This review expired.', stale: 'The destination or the agent’s access changed. Stage a new restore.',
    restored: 'Restore complete.' }[item.status];
  return view(item.mode === 'test-copy' ? 'Approve a private test restore' : 'Approve recovery',
    html`<p>Requested by <strong>${item.requester}</strong></p><p role="status">${status}</p>
      <section class="panel"><h2>Restore details</h2><dl class="release-impact">
        <div><dt>Backup</dt><dd>${item.source} · ${preservationDate(item.cutoff)}</dd></div>
        <div><dt>Destination</dt><dd>${item.destination.name}<br>${item.destination.origin}</dd></div>
        <div><dt>Mode</dt><dd>${mode}</dd></div>
        <div><dt>Reader access</dt><dd>${item.mode === 'test-copy' ? 'Installation administrator only' : 'Available releases reopen at their exact links.'}</dd></div>
      </dl>${archiveCoverage(item.counts)}</section>
      ${item.status === 'pending' ? html`<form class="editorial-actions" method="post" action="${item.path}">
        <input type="hidden" name="digest" value="${item.digest}">
        <button name="decision" value="approve">Approve this exact restore</button>
        <button name="decision" value="decline" class="secondary-action">Decline</button>
      </form>` : ''}
      <p><a href="/work/transfers?tab=backup">Back to Backup and restore</a></p>`, actor);
}
