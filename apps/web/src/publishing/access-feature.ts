import { randomUUID } from 'node:crypto';
import type { Context } from 'cordis';
import { html } from 'hono/html';
import { definePlugin, type NativeRoute } from '../../../../packages/sdk/src/sdk.ts';
import { PublishingError, recordId } from '../../../../packages/runtime/src/record-input.ts';
import { publishingOrigin } from '../../../../packages/runtime/src/config.ts';
import { validBrowserCsrf } from '../../../../packages/access/src/session-tokens.ts';
import {
  accessInvalid, accessPath, accessUnavailable, recoveryCategories, type PublishingPrincipal,
} from '../../../../packages/access/src/default-workspace-access.ts';
import type {} from '../../../../packages/access/src/default-broker-administration.ts';
import type {} from '../../../../packages/access/src/identity-link-operations.ts';
import type {} from '../../../../packages/access/src/invitation-delivery.ts';
import type {} from '../../../../packages/workspace/src/publishing-invitations.ts';

const routes = {
  account: { id: 'publishing-account-access', pattern: accessPath, path: accessPath },
  group: { id: 'publishing-group-invitations', pattern: '/work/groups/[group]/invitations', path: '/work/groups/{group}/invitations' },
  recipient: { id: 'publishing-invitation', pattern: '/work/invitations/[invitation]', path: '/work/invitations/{invitation}' },
};
const native: NativeRoute[] = Object.values(routes).map(({ id, path }) => ({
  id: id + '-submit', method: 'POST', path, forPage: id,
}));
const groupPath = (group: string) => `/work/groups/${recordId(group)}/invitations`;
const invitationPath = (id: string) => `/work/invitations/${recordId(id)}`;
const statusLabel = (status: string) => status.replaceAll('_', ' ');
const url = (path: string, params: Record<string, string>) => `${path}?${new URLSearchParams(params)}`;
const signIn = (path: string) => url('/auth/sign-in', { continue: path });
const token = (actor: PublishingPrincipal) => html`<input type="hidden" name="csrf" value="${actor.csrfToken}">
  <input type="hidden" name="key" value="${randomUUID()}">`;
const opt = (id: string, label: string) => html`<option value="${id}">${label}</option>`;
const submit = (action: string, label: string) => html`<button type="submit" name="action" value="${action}">${label}</button>`;
const field = (form: URLSearchParams, name: string) => form.get(name) ?? '';
const revision = (form: URLSearchParams) => {
  const value = field(form, 'revision');
  if (!/^\d{1,9}$/.test(value)) throw accessInvalid('Reopen this page and review the current revision.');
  return Number(value);
};
type Page = { title: string; body: string; signedIn: boolean; status?: number };
type Selection = { group?: string; invitation?: string };

async function readMutation(request: Request, actor: PublishingPrincipal) {
  if (request.headers.get('Origin') !== publishingOrigin().origin) throw new PublishingError(403, 'Invalid request origin.');
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/x-www-form-urlencoded' ||
      Number(request.headers.get('Content-Length')) > 8192) throw accessInvalid('Submit this form from the workspace.');
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let body = '';
  if (!reader) throw accessInvalid('Missing form data.');
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      body += decoder.decode(value, { stream: true });
      if (body.length > 8192) {
        await reader.cancel();
        throw accessInvalid('The form is too large.');
      }
    }
  } finally { reader.releaseLock(); }
  const form = new URLSearchParams(body + decoder.decode());
  if (!validBrowserCsrf(actor.csrfToken, form.get('csrf'))) throw new PublishingError(403, 'Reopen this page and try again.');
  if (!/^[a-zA-Z0-9_-]{8,100}$/.test(field(form, 'key'))) throw accessInvalid('Reopen this page and try again.');
  return form;
}

function accessBrowser(ctx: Context) {
  const { publishingAccess: access, workspaceIdentityConnections: connections, workspaceRecovery: recovery,
    publishingInvitations: invitations, identityLinkPolicy: links, publishingBrokers: brokers } = ctx;
  const view = async (title: string, body: ReturnType<typeof html>, signedIn = true, status?: number): Promise<Page> =>
    ({ title, body: String(await body), signedIn, status });

  async function brokerAdministration(actor: PublishingPrincipal, query: URLSearchParams) {
    const { items, nextCursor } = await connections.list(actor as never, { cursor: query.get('brokerCursor') ?? undefined });
    const check = query.get('test');
    return html`<section class="panel" id="brokers"><h2>Identity brokers</h2>
      ${check === 'passed' ? html`<p role="status">The provider proof passed. Verify this revision to enable sign-in.</p>` :
        check === 'failed' || check === 'unavailable' ? html`<p role="status">The provider proof could not be verified. Review the settings and try again.</p>` : ''}
      ${items.length ? await Promise.all(items.map(async item => {
        const options = await connections.options(actor as never, item.id);
        const [reference] = options.items;
        return html`<article class="panel"><h3>${reference?.issuerLabel ?? item.provider}</h3>
          <p>Status: ${item.state}${item.checkedAt ? html` · Last checked <time datetime="${item.checkedAt}">${item.checkedAt}</time>` : ''}</p>
          ${reference ? html`<p>Issuer <code>${reference.issuer}</code> · Client <code>${reference.clientId}</code></p>
            <form class="form" method="post">
              ${token(actor)}<input type="hidden" name="connection" value="${item.id}"><input type="hidden" name="revision" value="${item.revision}">
              ${submit('broker-configure', 'Save provisioned configuration')}
              ${item.state !== 'unconfigured' ? html`<a href="${url('/auth/sign-in', { provider: item.provider, 'test-connection': item.id })}">Test connection</a>` : ''}
              ${['configured', 'failed', 'disabled'].includes(item.state) ? submit('broker-verify', 'Verify and enable') : ''}
              ${item.state !== 'unconfigured' && item.state !== 'disabled' ? html`<label>Reason for disabling<input name="reason" maxlength="500"></label>${submit('broker-disable', 'Disable connection')}` : ''}
            </form>` : html`<p>This broker has no deployment configuration.</p>
              ${item.state !== 'disabled' ? html`<form class="form" method="post">${token(actor)}
                <input type="hidden" name="connection" value="${item.id}"><input type="hidden" name="revision" value="${item.revision}">
                <label>Reason for disabling<input name="reason" maxlength="500" required></label>${submit('broker-disable', 'Disable connection')}
              </form>` : ''}`}
          </article>`;
      })) : html`<p>No identity brokers are provisioned for this installation.</p>`}
      ${nextCursor ? html`<a href="${url(accessPath, { brokerCursor: nextCursor })}#brokers">Next brokers</a>` : ''}
    </section>`;
  }

  async function reviewRecovery(actor: PublishingPrincipal, query: URLSearchParams) {
    const selected = query.get('case');
    const result = selected ? await recovery.read(actor, selected, new Date()) : undefined;
    const { items, nextCursor } = await recovery.list(actor, { cursor: query.get('recoveryCursor') ?? undefined }, new Date());
    const accounts = await access.accounts();
    return html`<section class="panel" id="recovery-review"><h2>Recovery administration</h2>
      ${accounts.length > 1 ? html`<form method="post" class="form"><h3>Open a recovery case</h3>${token(actor)}
        <label>First account<select name="first" required><option value="">Choose an account</option>${accounts.map(a => opt(a.id, a.email))}</select></label>
        <label>Second account<select name="second" required><option value="">Choose a different account</option>${accounts.map(a => opt(a.id, a.email))}</select></label>
        ${submit('recovery-open', 'Open case')}</form>` : html`<p>Two verified workspace accounts are needed to open a case.</p>`}
      ${items.length ? html`<ul class="record-list">${items.map(item => html`<li><a href="${item.path}#recovery-review">${item.id}</a> · ${statusLabel(item.state)}</li>`)}</ul>` : ''}
      ${nextCursor ? html`<a href="${url(accessPath, { recoveryCursor: nextCursor })}#recovery-review">Next recovery cases</a>` : ''}
      ${result ? html`<article class="panel"><h3>Case ${result.id}</h3><p>${statusLabel(result.state)}</p>
        <ul class="record-list">${result.proofs.map(proof => html`<li>${proof.participantId} · ${proof.provider} ·
          ${proof.verifiedAt ? html`<time datetime="${proof.verifiedAt}">${proof.verifiedAt}</time>` : 'Awaiting proof'}</li>`)}</ul>
        ${result.disposition ? html`<p>Kept separate. ${result.disposition.reason}</p>` : ''}
        ${result.state === 'review_ready' ? html`<form method="post" class="form">${token(actor)}
          <input type="hidden" name="recovery" value="${result.id}"><input type="hidden" name="revision" value="${result.revision}">
          ${result.impacts.map(impact => html`<label><input type="checkbox" name="reviewed" value="${impact.kind}" required>
            Review ${statusLabel(impact.kind)}: ${impact.state}</label>`)}
          <label>Decision reason<textarea name="reason" maxlength="500" required></textarea></label>
          ${submit('recovery-resolve', 'Record decision to keep accounts separate')}</form>` : ''}
      </article>` : ''}
    </section>`;
  }

  async function accountPage(request: Request, actor?: PublishingPrincipal) {
    const query = new URL(request.url).searchParams;
    const enabled = await brokers.enabled();
    if (!actor) {
      return view('Sign in', html`<section class="panel"><h2>Choose a sign-in method</h2>
        <p><a href="/auth/sign-in">Sign in with your TreeSeed account</a></p>
        ${enabled.map(provider => html`<p><a href="${url('/auth/sign-in', { provider: provider.id })}">Sign in with ${provider.label}</a></p>`)}
      </section>`, false);
    }
    const identities = await access.linked(actor);
    const cases = await access.recoveries(actor);
    return view('Sign-in access', html`<p><a href="/work/account">Account settings</a></p>
      <section class="panel"><h2>Sign-in methods</h2>
        ${identities.length ? html`<ul class="record-list">${identities.map(identity => html`<li>
          ${identity.provider === 'local' ? 'TreeSeed account' : brokers.references[identity.provider]?.label ?? identity.provider}
          ${identity.provider !== 'local' ? html`<form method="post">${token(actor)}
            <input type="hidden" name="identity" value="${identity.id}">${submit('unlink', 'Disconnect')}</form>` : ''}</li>`)}</ul>`
          : html`<p>Sign out and sign in again to register this session for account recovery.</p>`}
        ${enabled.filter(provider => !identities.some(identity => identity.provider === provider.id)).map(provider => html`<form method="post">${token(actor)}
          <input type="hidden" name="provider" value="${provider.id}">${submit('link', `Connect ${provider.label}`)}</form>`)}
      </section>
      <section class="panel"><h2>Your recovery cases</h2>
        ${query.get('recovery') === 'verified' ? html`<p role="status">Your sign-in proof was accepted.</p>` : ''}
        ${query.get('issue') ? html`<p role="status">The sign-in proof did not complete. Start a new verification from this page.</p>` : ''}
        ${cases.length ? html`<ul class="record-list">${await Promise.all(cases.map(async item => html`<li>
          ${item.id} · ${statusLabel(item.state)}
          ${item.proofRequired ? (await recovery.proofProviders(actor, item.id)).map(provider => html`<form method="post">${token(actor)}
            <input type="hidden" name="recovery" value="${item.id}"><input type="hidden" name="provider" value="${provider}">
            ${submit('recovery-prove', `Verify ${brokers.references[provider]?.label ?? 'TreeSeed account'}`)}</form>`) : ''}</li>`))}</ul>`
          : html`<p>You have no recovery cases.</p>`}
      </section>
      ${actor.administrator ? await brokerAdministration(actor, query) : ''}
      ${actor.administrator ? await reviewRecovery(actor, query) : ''}`);
  }

  async function groupPage(actor: PublishingPrincipal, group: string) {
    const items = await invitations.list(actor, group);
    return view('Group invitations', html`<p><a href="/work/groups/${group}">Back to working group</a></p>
      <section class="panel"><h2>Invite someone</h2>
        ${invitations.canDeliver ? html`<form method="post" class="form">${token(actor)}
          <label>Email address<input name="email" type="email" maxlength="254" required></label>
          <label>Role<select name="role">${['reader', 'editor', 'publisher'].map(role => opt(role, role))}</select></label>
          ${submit('issue', 'Send invitation')}</form>`
          : html`<p>Connect identity administration to provision accounts and send invitations.</p>`}
      </section>
      <section class="panel"><h2>Pending invitations</h2>
        ${items.length ? html`<ul class="record-list">${items.map(item => html`<li><span>${item.email} · ${item.role} · ${statusLabel(item.delivery)}</span>
          <form method="post">${token(actor)}<input type="hidden" name="invitation" value="${item.id}">
            ${item.subject ? html`<a href="${invitationPath(item.id)}">Invitation link</a>` : ''}
            ${item.delivery === 'needs_review' && invitations.canDeliver ? submit('retry', 'Retry delivery') : ''}${submit('cancel', 'Cancel invitation')}
          </form></li>`)}</ul>` : html`<p>No invitations are pending.</p>`}
      </section>`);
  }

  async function accountAction(actor: PublishingPrincipal, form: URLSearchParams) {
    const action = field(form, 'action');
    const key = field(form, 'key');
    const provider = field(form, 'provider');
    const id = field(form, 'recovery');
    if (action === 'link' || action === 'recovery-prove') {
      if (!actor.sessionIdentityId || (provider !== 'local' && !await brokers.available(provider))) throw accessUnavailable();
      const intent = await links.begin(actor as never, provider, key, action === 'recovery-prove' ? id : undefined) as { nextPath: string };
      return intent.nextPath;
    }
    if (action === 'unlink') {
      const identity = (await access.linked(actor)).find(binding => binding.id === field(form, 'identity') && binding.provider !== 'local');
      if (!identity) throw accessUnavailable();
      await links.unlink(actor as never, identity.id, key);
      return accessPath;
    }
    access.requireAdmin(actor);
    const reason = field(form, 'reason').trim();
    if (reason.length > 500) throw accessInvalid('Use 500 characters or fewer for the reason.');
    if (action === 'recovery-open') {
      const [first, second] = await Promise.all([access.recoverySubject(field(form, 'first')), access.recoverySubject(field(form, 'second'))]);
      return url(accessPath, { case: await recovery.open(actor.workspaceId, first, second) }) + '#recovery-review';
    }
    if (action === 'recovery-resolve') {
      await recovery.resolve(actor, id, { expectedRevision: revision(form), reason, decision: 'keep_separate',
        reviewedCategories: form.getAll('reviewed').filter(value => recoveryCategories.some(category => category === value)) }, key, new Date());
      return url(accessPath, { case: id }) + '#recovery-review';
    }
    const connection = field(form, 'connection');
    const expectedRevision = revision(form);
    if (action === 'broker-configure') {
      const { items: [reference] } = await connections.options(actor as never, connection);
      if (!reference) throw accessUnavailable();
      const { issuer, clientId, credentialRef } = reference;
      await connections.change(actor as never, connection,
        { operation: 'saveIdentityConnection', settings: { expectedRevision, issuer, clientId, credentialRef } }, key);
    } else if (action === 'broker-verify') {
      await connections.change(actor as never, connection, { operation: 'verifyIdentityConnection', settings: { expectedRevision } }, key);
    } else if (action === 'broker-disable') {
      await connections.change(actor as never, connection,
        { operation: 'disableIdentityConnection', settings: { expectedRevision, reason } }, key);
    } else throw accessInvalid('Select an account action.');
    return accessPath + '#brokers';
  }

  return {
    async show(request: Request, selection: Selection): Promise<Page | Response> {
      const actor = await access.principal(request);
      try {
        if (selection.group) {
          if (!actor) return Response.redirect(new URL('/auth/sign-in', request.url), 303);
          return await groupPage(actor, recordId(selection.group));
        }
        if (selection.invitation) {
          const path = invitationPath(selection.invitation);
          if (!actor) return Response.redirect(new URL(signIn(path), request.url), 303);
          const item = await invitations.forRecipient(actor, selection.invitation);
          return view('Working group invitation', html`<section class="panel"><p>Join <strong>${item.group}</strong> as a ${item.role}.</p>
            <form class="form" method="post" action="${path}">${token(actor)}${submit('accept', 'Accept invitation')}</form></section>`);
        }
        return await accountPage(request, actor);
      } catch (error) {
        if (!(error instanceof PublishingError)) throw error;
        return view('Access unavailable', html`<p>${error.message}</p>`, Boolean(actor), error.status);
      }
    },
    async submit(request: Request, selection: Selection) {
      try {
        const actor = await access.principal(request);
        if (!actor) throw accessUnavailable();
        const form = await readMutation(request, actor);
        const action = field(form, 'action');
        let destination: string;
        if (selection.group) {
          const group = recordId(selection.group);
          if (action === 'issue') await invitations.issue(actor, group, field(form, 'email'), field(form, 'role'));
          else if (action === 'retry' || action === 'cancel') await invitations.change(actor, group, field(form, 'invitation'), action === 'retry');
          else throw accessInvalid('Select an invitation action.');
          destination = groupPath(group);
        } else if (selection.invitation) {
          if (action !== 'accept') throw accessInvalid('Select an invitation action.');
          destination = '/work/groups/' + await invitations.accept(actor, selection.invitation);
        } else {
          destination = await accountAction(actor, form);
        }
        return new Response(null, { status: 303, headers: { Location: destination, 'Cache-Control': 'no-store' } });
      } catch (error) {
        if (!(error instanceof PublishingError)) throw error;
        const path = new URL(request.url).pathname;
        const body = await html`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Request unavailable</title>
          <link rel="stylesheet" href="/theme.css"></head><body><main class="publishing-main"><h1>Request unavailable</h1>
          <p>${error.message}</p><p><a href="${path}">Back to the form</a></p></main></body></html>`;
        return new Response(String(body), { status: error.status, headers: { 'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'self'; frame-ancestors 'none'" } });
      }
    },
  };
}

export type PublishingAccessPage = ReturnType<typeof accessBrowser>['show'];

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingAccess', 'workspaceIdentityConnections', 'workspaceRecovery', 'identityLinkPolicy',
    'publishingInvitations', 'invitationAccountDelivery', 'publishingBrokers', 'installedIdentityPolicy'],
  routes: Object.values(routes).map(({ id, pattern }) => ({ id, pattern, entrypoint: './../pages/publishing-access.astro' })),
  native,
  nativeHandlers(ctx) {
    const browser = accessBrowser(ctx);
    return Object.fromEntries(native.map(({ id }) => [id, (request: Request, params: Selection) => browser.submit(request, params)]));
  },
  requestContext(ctx) {
    const browser = accessBrowser(ctx);
    const proofOrigins = new Set([ctx.installedIdentityPolicy.issuer.origin,
      ...Object.values(ctx.publishingBrokers.references).map(({ issuer }) => new URL(issuer).origin)]);
    return async () => ({ publishingAccessPage: browser.show, publishingAccessProofOrigins: [...proofOrigins] });
  },
});
