import { randomUUID } from 'node:crypto';
import { html } from 'hono/html';
import type { Context } from 'cordis';
import { PublishingError } from '../../../../packages/runtime/src/record-input.ts';
import { agentAccessHours, agentPeoplePath } from '../../../../packages/access/src/publishing-agent-access.ts';
import { readMutation } from './access-form.ts';

const labels = {
  awaiting_sponsor: 'Awaiting your decision', approved: 'Active', denied: 'Denied',
  expired: 'Expired', revoked: 'Revoked', exhausted: 'Used',
};

export function publishingAgentPeople(agents: Context['publishingAgentAccess'], access: Context['publishingAccess']) {
  return {
    async panel(request: Request, group: string) {
      const actor = await access.principal(request);
      if (!actor) return '';
      const rows = await agents.people(actor.id, group);
      const query = new URL(request.url).searchParams;
      const selected = query.get('request');
      const review = rows.find(row => row.id === selected);
      const feedback = { approved: 'Agent access granted.', denied: 'Request denied.', revoked: 'Agent access revoked.' };
      const result = query.get('decision') ?? '';
      const message = Object.hasOwn(feedback, result) ? feedback[result as keyof typeof feedback] : undefined;
      const action = `/work/groups/${group}/agent-access`;
      const clientFields = (record: string, revision: number) => html`
        <input type="hidden" name="record" value="${record}">
        <input type="hidden" name="revision" value="${revision}">
        <input type="hidden" name="csrf" value="${actor.csrfToken}">
        <input type="hidden" name="key" value="${randomUUID()}">`;
      const date = (at: Date) => new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(at) + ' UTC';
      const grantTitle = (row: typeof rows[number]) => html`
        <strong>${row.agent_name}</strong><br>
        <a href="/work/books/${row.book_id}?edition=${row.edition_id}">${row.title}</a>
        <span class="secondary"> · Edition ${row.edition_number}</span>`;
      if (review) {
        return html`<section class="panel" aria-labelledby="agent-review-heading">
            <h2 id="agent-review-heading">Review ${review.agent_name}’s request</h2>
            <p>${grantTitle(review)}</p>
            <p>${review.purpose}</p>
            <dl class="agent-facts">
              <div><dt>Sponsor</dt><dd>${actor.email}</dd></div>
              <div><dt>Permission</dt><dd>${review.one_use ? 'Read this edition once' : 'Read this edition until access expires'}</dd></div>
              ${review.status !== 'awaiting_sponsor' ? html`<div><dt>Status</dt><dd>${labels[review.status]}</dd></div>` : ''}
              ${review.expires_at ? html`<div><dt>Expires</dt><dd><time datetime="${review.expires_at.toISOString()}">${date(review.expires_at)}</time></dd></div>` : ''}
            </dl>
            ${review.status === 'awaiting_sponsor' ? html`<form class="form" method="post" action="${action}">
              ${clientFields(review.id, review.revision)}
              <label>Access expires in<select name="hours"><option value="1">1 hour</option><option value="24" selected>1 day</option><option value="168">7 days</option></select></label>
              <div class="agent-actions"><button name="action" value="approve">Grant access</button>
                <button name="action" value="deny" class="quiet-action">Deny request</button></div>
            </form>` : ''}
            <p><a href="${agentPeoplePath(group)}">Back to agent access</a></p>
          </section>`;
      }
      return html`
        <section class="panel" aria-labelledby="agent-access-heading">
          <h2 id="agent-access-heading">Agent access</h2>
          ${message ? html`<p role="status">${message}</p>` : ''}
          ${selected ? html`<p role="alert">This request is unavailable.</p>` : ''}
          ${rows.length ? html`<ul class="record-list agent-access-list">${rows.map(row => html`<li>
            <div>${grantTitle(row)}<div class="secondary">${row.one_use ? 'One-time access' : 'Read access'} · ${labels[row.status]}
              ${row.expires_at && row.status === 'approved' ? html` · Expires <time datetime="${row.expires_at.toISOString()}">${date(row.expires_at)}</time>` : ''}
            </div></div>
            ${row.status === 'awaiting_sponsor' ? html`<a href="${agentPeoplePath(group, row.id)}">Review request</a>`
              : row.status === 'approved' || row.status === 'exhausted' ? html`
                ${query.get('revoke') === row.id ? html`<form class="form" method="post" action="${action}" aria-label="Revoke access for ${row.agent_name}">
                  ${clientFields(row.grant_id!, row.grant_revision!)}
                  <label>Reason for revoking access<input name="reason" maxlength="240" required></label>
                  <div class="agent-actions"><button name="action" value="revoke" class="withdraw-action">Revoke access</button>
                    <a href="${agentPeoplePath(group)}">Cancel</a></div>
                </form>` : html`<a href="${agentPeoplePath(group)}&amp;revoke=${row.id}">Revoke access</a>`}`
              : row.revoke_reason ? html`<span class="secondary">${row.revoke_reason}</span>` : ''}
          </li>`)}</ul>` : html`<p class="secondary">Requests from agents you sponsor appear here.</p>`}
        </section>`;
    },

    async submit(request: Request, group: string) {
      const actor = await access.principal(request);
      if (!actor) throw new PublishingError(403, 'Sign in to manage agent access.');
      const form = await readMutation(request, actor);
      const action = form.get('action');
      const record = form.get('record') ?? '';
      const revision = Number(form.get('revision'));
      const reason = form.get('reason')?.trim() ?? '';
      const hours = Number(form.get('hours'));
      const key = form.get('key')!;
      if (!Number.isSafeInteger(revision) || revision < 1) throw new PublishingError(422, 'Reopen People to review this change.');
      let result: { status: string };
      if (action === 'approve' && agentAccessHours.some(duration => duration === hours)) {
        result = await agents.decide(actor.id, group, { action, record, revision, hours }, key);
      } else if (action === 'deny') {
        result = await agents.decide(actor.id, group, { action, record, revision }, key);
      } else if (action === 'revoke' && reason && reason.length <= 240) {
        result = await agents.decide(actor.id, group, { action, record, revision, reason }, key);
      } else {
        throw new PublishingError(422, 'Choose a valid decision and fill in the required details.');
      }
      return new Response(null, { status: 303, headers: { Location: agentPeoplePath(group) + '&decision=' + result.status } });
    },
  };
}
