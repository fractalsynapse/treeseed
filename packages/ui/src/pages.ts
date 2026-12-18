import { html, raw } from 'hono/html';
import { renderBookMarkdown } from '../../knowledge/src/reader.ts';
import type { Edition, Release } from '../../publication/src/collections.ts';

export function page(_title: string, body: ReturnType<typeof html>) {
  return body;
}

export function editor(group: string, options: Edition[], edition?: Edition) {
  return html`<form method="post" action="/work/books" class="panel form">
    <h2>${edition ? 'Revise book' : 'New book'}</h2>
    <input type="hidden" name="group" value="${group}">
    ${edition ? html`<input type="hidden" name="book" value="${edition.book_id}"><input type="hidden" name="base" value="${edition.id}">` : ''}
    <label>Title<input name="title" required maxlength="160" value="${edition?.title ?? ''}"></label>
    <label>Book text<textarea name="markdown" required rows="12">${edition?.markdown ?? ''}</textarea></label>
    <label>Linked edition<select name="related"><option value="">No link</option>${options.map(item =>
      html`<option value="${item.id}" ${item.id === edition?.related ? 'selected' : ''}>${item.title} · Edition ${item.number}</option>`)}</select></label>
    <button type="submit">Save edition</button>
  </form>`;
}

type ReleaseReference = { title: string; exact: string; download: string; xml?: string };

export function releaseReader(release: Pick<Release, 'manifest'>, reference?: ReleaseReference) {
  return html`<div class="release-layout${reference ? '' : ' release-preview'}">
    <details class="release-toc" open>
      <summary>Contents</summary>
      <nav aria-label="Contents"><h2>Contents</h2><ol>${release.manifest.map(book =>
        html`<li><a href="#book-${book.id}">${book.title}</a></li>`)}</ol></nav>
    </details>
    <div class="release-content">
      ${reference ? html`<header class="release-heading"><p>Collection release</p><h1>${reference.title}</h1></header>` : ''}
      ${release.manifest.map(book => {
        const rendered = renderBookMarkdown(book.markdown, `edition-${book.id}-`);
        return html`<article class="release-book prose" id="book-${book.id}">
          <header><h2>${book.title}</h2><p class="secondary">Edition ${book.number}</p></header>
          ${book.related ? html`<p><a href="#book-${book.related}">Related book</a></p>` : ''}
          ${raw(rendered.html)}
        </article>`;
      })}
    </div>
    ${reference ? html`<aside class="release-reference panel" aria-label="Release reference">
      <h2>Cite this release</h2>
      <p class="secondary">Use the exact link to cite these selected editions in their published order.</p>
      <a href="${reference.exact}">Exact release</a>
      <a class="secondary-action" href="${reference.download}">Download Markdown</a>
      ${reference.xml ? html`<a class="secondary-action" href="${reference.xml}">Download XML</a>` : ''}
    </aside>` : ''}
  </div>`;
}
