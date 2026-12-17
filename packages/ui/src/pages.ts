import { html, raw } from 'hono/html';
import { renderBookMarkdown } from '../../knowledge/src/reader.ts';
import type { Edition, Release } from '../../publication/src/collections.ts';

export function page(_title: string, body: ReturnType<typeof html>) {
  return body;
}

export function editor(group: string, options: Edition[], edition?: Edition) {
  return html`<form method="post" action="/work/books" class="panel form">
    <input type="hidden" name="group" value="${group}">
    ${edition ? html`<input type="hidden" name="book" value="${edition.book_id}"><input type="hidden" name="base" value="${edition.id}">` : ''}
    <label>Title<input name="title" required maxlength="160" value="${edition?.title ?? ''}"></label>
    <label>Book text<textarea name="markdown" required rows="12">${edition?.markdown ?? ''}</textarea></label>
    <label>Linked edition<select name="related"><option value="">No link</option>${options.map(item =>
      html`<option value="${item.id}" ${item.id === edition?.related ? 'selected' : ''}>${item.title} · Edition ${item.number}</option>`)}</select></label>
    <button type="submit">Save edition</button>
  </form>`;
}

export function releaseReader(release: Pick<Release, 'manifest'>) {
  return html`<aside class="panel"><h2>Contents</h2><ol>${release.manifest.map(book =>
    html`<li><a href="#book-${book.id}">${book.title}</a> <span class="secondary">Edition ${book.number}</span></li>`)}</ol></aside>
  ${release.manifest.map(book => {
    const rendered = renderBookMarkdown(book.markdown, `edition-${book.id}-`);
    return html`<article class="panel prose" id="book-${book.id}">
      <h2>${book.title}</h2><p class="secondary">Edition ${book.number}</p>
      ${book.related ? html`<p><a href="#book-${book.related}">Related book</a></p>` : ''}
      ${raw(rendered.html)}
    </article>`;
  })}`;
}
