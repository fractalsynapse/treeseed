import { html } from 'hono/html';
import type { Context } from 'cordis';
import type { Actor } from '../../../../packages/access/src/publishing-identity.ts';
import { PublishingError } from '../../../../packages/runtime/src/record-input.ts';
import type {} from '../../../../packages/knowledge/src/research-references.ts';

export const researchPath = '/work/research';

export async function savedReferences(service: Context['publishingResearchReferences'], actor: Actor, url: URL) {
  const requested = Number(url.searchParams.get('page') ?? '1');
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1;
  const { items, next } = await service.list(actor, page);
  const title = 'Saved references';
  return html`<section aria-label="${title}">
    ${url.searchParams.get('saved') === '1' ? html`<p role="status">Reference saved.</p>` : ''}
    ${items.length ? html`<ul class="research-list">${items.map(({ id, target }) => html`
      <li class="panel">
        <div>${target ? html`
          <a href="${target.url}">${target.sectionTitle ?? target.title}</a>
          <span class="secondary">${target.sectionTitle ? target.title + ' · ' : ''}Edition ${target.number}
            ${target.collection ? ' · ' + target.collection : ' · Workspace'}</span>`
          : html`<strong>Reference unavailable</strong>`}</div>
        <form action="${researchPath}" method="post">
          <input type="hidden" name="action" value="remove">
          <input type="hidden" name="reference" value="${id}">
          <button type="submit" class="shell-icon" aria-label="Remove saved reference" title="Remove saved reference">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.65" aria-hidden="true">
              <path d="M4 7h16M10 4h4m-8 3 1 13h10l1-13M10 10v7m4-7v7"/>
            </svg>
          </button>
        </form>
      </li>`)} </ul>`
      : html`<p>No references on this page.</p><a href="/work/search">Find knowledge</a>`}
    ${page > 1 || next ? html`<nav class="research-paging" aria-label="Saved reference pages">
      ${page > 1 ? html`<a href="?page=${page - 1}">Previous page</a>` : ''}
      ${next ? html`<a href="?page=${page + 1}">Next page</a>` : ''}
    </nav>` : ''}
  </section>`;
}

export async function changeSavedReference(service: Context['publishingResearchReferences'], actor: Actor, request: Request) {
  const asJson = request.headers.get('Accept') === 'application/json';
  const form = await request.formData();
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' && value ? value : undefined;
  };
  try {
    if (field('action') === 'remove') {
      await service.remove(actor, field('reference') ?? '');
      return new Response(null, { status: 303, headers: { Location: researchPath } });
    }
    if (field('action') !== 'save') throw new PublishingError(400, 'Choose how to update the reference.');
    const reference = await service.add(actor, { edition: field('edition') ?? '', section: field('section'),
      book: field('book'), slug: field('slug'), release: field('release') });
    return asJson ? Response.json(reference)
      : new Response(null, { status: 303, headers: { Location: researchPath + '?saved=1' } });
  } catch (error) {
    if (!asJson || !(error instanceof PublishingError)) throw error;
    return Response.json({ message: error.message }, { status: error.status });
  }
}
