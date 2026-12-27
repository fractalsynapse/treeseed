import { html } from 'hono/html';
import type { Actor } from '../../../../packages/access/src/publishing-identity.ts';
import type { ExchangeRelease, LocalExchangeImport } from '../../../../packages/publication/src/knowledge-exchange/plugin.ts';
import type { knowledgeExchange } from '../../../../packages/publication/src/knowledge-exchange/exchange.ts';
import { PublishingError, recordId } from '../../../../packages/runtime/src/record-input.ts';
import type { WorkingGroups } from '../../../../packages/workspace/src/working-groups.ts';

export type BrowserKnowledgeExchange = ReturnType<typeof knowledgeExchange<Actor>>;
type View = (title: string, body: ReturnType<typeof html>, actor: Actor, status?: number) => Promise<Response>;
const title = 'Knowledge marketplace';
const fieldLimit = 140;
const identifier = /^[a-zA-Z0-9][a-zA-Z0-9._~-]{0,159}$/;

export function knowledgePath(group: string, fields: Record<string, string> = {}) {
  const query = new URLSearchParams(fields);
  return '/work/groups/' + encodeURIComponent(group) + '/knowledge' + (query.size ? '?' + query : '');
}

function invalid() {
  return new PublishingError(400, 'Choose an exact Knowledge release or return to search.');
}

function selected(fields: URLSearchParams) {
  const listingId = fields.get('listing') ?? '';
  const releaseId = fields.get('release') ?? '';
  if (!identifier.test(listingId) || !identifier.test(releaseId)) throw invalid();
  return { listingId, releaseId };
}

function checksum(form: URLSearchParams) {
  const hash = form.get('sha256') ?? '';
  if (!/^[a-f0-9]{64}$/.test(hash)) throw invalid();
  return hash;
}

async function boundedForm(request: Request) {
  const limit = 2048;
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/x-www-form-urlencoded' ||
      Number(request.headers.get('Content-Length')) > limit) throw invalid();
  let size = 0;
  const body = request.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, stream) {
      size += chunk.byteLength;
      if (size > limit) throw invalid();
      stream.enqueue(chunk);
    },
  }));
  return new URLSearchParams(await new Response(body).text());
}

function releaseFacts(release: ExchangeRelease, link: boolean) {
  const { descriptor } = release;
  return html`<dl>
    <dt>Source citation</dt><dd class="transfer-checksum">${link ? html`<a href="${descriptor.citation}">${descriptor.citation}</a>` : descriptor.citation}</dd>
    <dt>Published</dt><dd><time datetime="${release.publishedAt}">${release.publishedAt.slice(0, 10)}</time></dd>
    <dt>Reuse terms</dt><dd>${descriptor.reuseTerms}</dd>
    <dt>SHA-256</dt><dd><code class="transfer-checksum">${descriptor.sha256}</code></dd>
  </dl><h3>Editions in this release</h3>
  <ol>${descriptor.editions.map(edition => html`<li>${edition.title} · Edition ${edition.number}</li>`)}</ol>`;
}

function importReceipt(receipt: LocalExchangeImport) {
  return html`<section class="panel" aria-labelledby="knowledge-sync-receipt">
    <h2 id="knowledge-sync-receipt">Sync complete</h2>
    <h3>Imported books</h3>
    <ul class="record-list">${receipt.books.map(book => html`<li><a href="/work/books/${book}">Open imported book</a></li>`)}</ul>
    ${receipt.collections.length ? html`<h3>Private collections</h3><ul class="record-list">${receipt.collections.map(collection =>
      html`<li><a href="/work/collections/${collection.id}">${collection.title}</a></li>`)}</ul>` : ''}
  </section>`;
}

export function knowledgeBrowser(groups: WorkingGroups, exchange: BrowserKnowledgeExchange, view: View) {
  return async (request: Request, actor: Actor, groupId: string) => {
    const group = (await groups.groups(actor)).find(item => item.id === recordId(groupId));
    if (!group) throw new PublishingError(404, 'Working group unavailable.');
    const path = knowledgePath(group.id);
    const canEdit = group.role !== 'reader';
    const back = html`<p><a href="/work/groups/${group.id}">Back to ${group.name}</a> · <a href="${path}">Find Knowledge</a></p>`;
    const show = (body: ReturnType<typeof html>, status = 200) => view(title, html`${back}${body}`, actor, status);

    try {
      if (request.method === 'POST') {
        if (!canEdit) throw new PublishingError(403, 'A group editor can pin and sync Knowledge releases.');
        const form = await boundedForm(request);
        const sha256 = checksum(form);
        const action = form.get('action');
        let id: string;
        if (action === 'pin') {
          ({ id } = await exchange.connect(actor, group.id, selected(form), sha256));
        } else if (action === 'sync') {
          id = recordId(form.get('pin'));
          await exchange.importCopy(actor, id, sha256, group.id);
        } else throw invalid();
        return new Response(null, { status: 303, headers: { Location: knowledgePath(group.id, { pin: id }) } });
      }

      const query = new URL(request.url).searchParams;
      const pin = query.get('pin');
      if (pin !== null) {
        const detail = await exchange.openPin(actor, group.id, recordId(pin));
        const { available, release, receipt } = detail;
        const status = available === null ? 'Marketplace unavailable. Try again later.'
          : available ? 'Available' : 'Unavailable';
        return show(html`<section class="panel"><h2>Pinned release</h2><p role="status">${status}</p>
          ${releaseFacts(release, available === true)}
          ${canEdit && available && !receipt ? html`<form class="form" method="post" action="${path}">
            <input type="hidden" name="pin" value="${detail.id}">
            <input type="hidden" name="sha256" value="${release.descriptor.sha256}">
            <button name="action" value="sync" type="submit">Sync editable copy</button>
          </form>` : ''}</section>${receipt ? importReceipt(receipt) : ''}`);
      }

      if (query.has('listing') || query.has('release')) {
        const release = await exchange.review(actor, group.id, selected(query));
        return show(html`<section class="panel"><h2>Review exact release</h2>${releaseFacts(release, true)}
          ${canEdit ? html`<form class="form" method="post" action="${path}">
            <input type="hidden" name="listing" value="${release.listingId}">
            <input type="hidden" name="release" value="${release.id}">
            <input type="hidden" name="sha256" value="${release.descriptor.sha256}">
            <button name="action" value="pin" type="submit">Pin this release</button>
          </form>` : ''}</section>`);
      }

      const q = query.get('q')?.trim() ?? '';
      const cursor = query.get('cursor') ?? undefined;
      if (q.length > fieldLimit || (cursor?.length ?? 0) > 2048) throw invalid();
      const pins = await exchange.listPins(actor, group.id, query.get('pinsAfter') ?? undefined);
      const results = q ? await exchange.discover(actor, group.id, q, cursor) : undefined;
      return show(html`<form class="panel form" method="get" action="${path}">
          <label>Search marketplace Knowledge<input type="search" name="q" value="${q}" maxlength="${fieldLimit}" required></label>
          <button type="submit">Search Knowledge</button>
        </form>
        ${results ? html`<section class="panel"><h2>Search results</h2>
          ${results.items.length ? html`<ul class="record-list">${results.items.map(hit => html`<li>
            <div><strong>${hit.title}</strong>
            ${hit.snippet ? html`<p class="secondary">${hit.snippet}</p>` : ''}</div>
            <a href="${knowledgePath(group.id, { listing: hit.listingId, release: hit.releaseId })}" aria-label="Review release containing ${hit.title}">Review release</a>
          </li>`)}</ul>` : html`<p>No Knowledge releases matched your search.</p>`}
          ${results.nextCursor ? html`<a href="${knowledgePath(group.id, { q, cursor: results.nextCursor })}">Next search results</a>` : ''}
        </section>` : ''}
        <section class="panel"><h2>Pinned releases</h2>
          ${pins.items.length ? html`<ul class="record-list">${pins.items.map(({ id, release }) => {
            const edition = release.descriptor.editions[0];
            return html`<li><a href="${knowledgePath(group.id, { pin: id })}">${edition ? `${edition.title} · Edition ${edition.number}` : 'Collection release'}</a>
              <time datetime="${release.publishedAt}">${release.publishedAt.slice(0, 10)}</time></li>`;
          })}</ul>` : html`<p>No pinned releases on this page.</p>`}
          ${pins.next ? html`<a href="${knowledgePath(group.id, { pinsAfter: pins.next })}">Next pinned releases</a>` : ''}
        </section>`);
    } catch (error) {
      if (!(error instanceof PublishingError)) throw error;
      return show(html`<section class="panel"><h2>Knowledge request unavailable</h2><p role="alert">${error.message}</p></section>`, error.status);
    }
  };
}
