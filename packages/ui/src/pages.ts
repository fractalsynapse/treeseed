import { html, raw } from 'hono/html';
import type { ReaderEvidence } from '../../knowledge/src/evidence-links.ts';
import { renderBookMarkdown } from '../../knowledge/src/reader.ts';
import { bookAnchor, editionCitation, releaseCitation, sectionAnchor, sectionPrefix } from '../../knowledge/src/publishing-references.ts';
import type { PublicCollectionCorrections } from '../../publication/src/collection-disposition-contract.ts';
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

type ReleaseReference = {
  title: string; exact: string; canonical?: string; publishedAt?: string; download: string; xml?: string; selected?: string;
  save?: { slug: string; release: string };
  corrections?: PublicCollectionCorrections;
  versions?: readonly { id: string; title: string; publishedAt: Date; current: boolean; number: number; path: string }[];
};
type WorkspaceReference = { canonical: string; save?: boolean } | { preview: true };
type CitationOption = { anchor: string; url: string; label: string; citation: string; edition?: string; book?: string; section?: string };

const readerIcons = {
  fullscreen: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  exit: 'M4 9h5V4m6 0v5h5M9 20v-5H4m16 0h-5v5',
  bookmark: 'M6 4h12v16l-6-4-6 4z',
  cite: 'M4 6h6v6H6c0 3-1 4-2 5m10-11h6v6h-4c0 3-1 4-2 5',
  versions: 'M12 4 3 9l9 5 9-5-9-5zm-9 9 9 5 9-5m-18 4 9 5 9-5',
};

function readerIcon(name: keyof typeof readerIcons) {
  return html`<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
    stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${readerIcons[name]}"/></svg>`;
}

function publicCorrections(corrections: PublicCollectionCorrections | undefined) {
  if (!corrections) return html``;
  return html`<section class="panel" aria-label="Release corrections"><h2>Release corrections</h2>
    ${corrections.successor ? html`<p>${corrections.successor.path ?
      html`A corrected release is available. <a href="${corrections.successor.path}">Read the corrected release</a>` :
      'The corrected release is unavailable.'}</p>` : ''}
    ${corrections.errata.map(item => html`<article><h3>Correction notice</h3><p class="release-correction-notice">${item.notice}</p></article>`)}
  </section>`;
}

export function releaseReader(release: Pick<Release, 'manifest'>, reference?: ReleaseReference, workspace?: WorkspaceReference, evidence?: ReadonlyMap<string, Record<string, ReaderEvidence>>) {
  const rendered = release.manifest.map(book => ({
    book, content: renderBookMarkdown(book.markdown, sectionPrefix(book.id), { evidence: evidence?.get(book.id) }),
  }));
  const interactive = Boolean(reference || workspace);
  const readingDraft = Boolean(workspace && 'preview' in workspace);
  const workspaceCitation = workspace && 'canonical' in workspace ? workspace : undefined;
  const canonical = workspaceCitation?.canonical ?? reference?.canonical ?? reference?.exact;
  const citationOptions: CitationOption[] = [];
  const context = reference && { title: reference.title, publishedAt: reference.publishedAt };
  if (reference && canonical) citationOptions.push({
    anchor: '', url: canonical, label: 'Release · ' + reference.title,
    citation: releaseCitation(reference.title, canonical, reference.publishedAt),
  });
  if (canonical) {
    for (const { book, content } of rendered) {
      const anchor = bookAnchor(book.id);
      const url = canonical + '#' + anchor;
      citationOptions.push({ anchor, url, edition: book.id, book: book.book_id, label: 'Book · ' + book.title, citation: editionCitation(book, url, context) });
      for (const section of content.passages) {
        const anchor = sectionAnchor(book.id, section.id);
        const url = canonical + '#' + anchor;
        citationOptions.push({ anchor, url, edition: book.id, book: book.book_id, section: section.id, label: 'Section · ' + section.title,
          citation: editionCitation(book, url, context, section.title) });
      }
    }
  }
  const releaseDate = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
  return html`<div class="publication-reading${interactive ? ' publication-reading-interactive' : ''}" ${interactive ? 'data-publication-reader' : ''}>
    ${interactive ? html`<div class="publication-reading-tools" aria-label="Reading controls">
      <label class="reader-section-picker" data-reader-section-picker hidden>Go to section
        <select data-reader-jump><option value="">Choose section</option>
          ${rendered.map(({ book, content }) => html`<optgroup label="${book.title}">
            <option value="${bookAnchor(book.id)}">Start of book</option>
            ${content.headings.map(heading => html`<option value="${sectionAnchor(book.id, heading.id)}">${heading.title}</option>`)}
          </optgroup>`)}
        </select>
      </label>
      <div class="publication-reading-actions">
        ${reference?.save || workspaceCitation?.save ? html`<button type="button" class="shell-icon" aria-label="Save reference"
          title="Save reference" data-reader-save data-slug="${reference?.save?.slug ?? ''}"
          data-release="${reference?.save?.release ?? ''}" hidden>${readerIcon('bookmark')}</button>` : ''}
        ${reference?.versions && reference.versions.length > 1 ? html`
          <a class="shell-icon" href="#reader-releases" aria-label="Release versions" title="Release versions">${readerIcon('versions')}</a>` : ''}
        ${canonical ? html`<button type="button" class="shell-icon" aria-label="Cite" title="Cite" data-reader-cite hidden>${readerIcon('cite')}</button>` : ''}
        <button type="button" class="shell-icon" aria-label="Full screen" title="Full screen" data-reader-fullscreen hidden>
          <span data-enter-fullscreen>${readerIcon('fullscreen')}</span><span data-exit-fullscreen hidden>${readerIcon('exit')}</span>
        </button>
      </div>
      ${reference?.save || workspaceCitation?.save ? html`<div class="reader-save-feedback" data-reader-save-feedback hidden>
        <span role="status" data-reader-save-status></span> <a href="/work/research">Saved references</a></div>` : ''}
    </div>` : ''}
    <div class="release-layout${reference ? '' : ' release-preview'}">
      <nav class="release-toc" aria-label="Contents"><h2>Contents</h2><ol>${rendered.map(({ book, content }) => html`
        <li><a href="#${bookAnchor(book.id)}">${book.title}</a>
          ${content.headings.length ? html`<ol>${content.headings.map(heading =>
            html`<li><a href="#${sectionAnchor(book.id,heading.id)}">${heading.title}</a></li>`)}</ol>` : ''}
        </li>`)}</ol></nav>
      <div class="release-content" data-reader-content>
        ${reference ? html`<header class="release-heading"><p>Collection release${reference.publishedAt ? html` · <time datetime="${reference.publishedAt}">${reference.publishedAt.slice(0, 10)}</time>` : ''}</p>
          <h1>${reference.title}</h1></header>` : ''}
        ${publicCorrections(reference?.corrections)}
        ${rendered.map(({ book, content }) => html`<article class="release-book prose" id="${bookAnchor(book.id)}">
          <header><h2>${book.title}</h2><p class="secondary">${readingDraft ? 'Draft' : 'Edition ' + book.number}</p></header>
          ${book.related && release.manifest.some(item => item.id === book.related) ? html`<p><a href="#${bookAnchor(book.related)}">Related book</a></p>` : ''}
          ${raw(content.html)}
        </article>`)}
      </div>
      ${reference ? html`<aside id="reader-releases" class="release-reference panel" aria-label="Release reference">
        ${reference.versions?.length ? html`<h2>Releases</h2><ul class="record-list release-versions">${reference.versions.map(version => html`
          <li><a href="${version.path}" aria-current="${version.id === reference.selected ? 'page' : 'false'}">
            Release ${version.number} · ${version.current ? 'Current' : 'Earlier'}<br><time datetime="${version.publishedAt.toISOString()}">${releaseDate.format(version.publishedAt)} UTC</time>
          </a></li>`)}</ul>` : html`<a href="${reference.exact}">Exact release</a>`}
        <a class="secondary-action" href="${reference.download}">Download Markdown</a>
        ${reference.xml ? html`<a class="secondary-action" href="${reference.xml}">Download XML</a>` : ''}
      </aside>` : ''}
    </div>
    ${citationOptions.length ? html`<dialog class="reader-citation-dialog" data-reader-citation aria-labelledby="reader-citation-title">
      <h2 id="reader-citation-title">Cite what you read</h2>
      <label>What to cite<select data-choose-citation>${citationOptions.map(option =>
        html`<option value="${option.url}" data-anchor="${option.anchor}" data-edition="${option.edition ?? ''}"
          data-book="${option.book ?? ''}" data-section="${option.section ?? ''}" data-citation="${option.citation}">${option.label}</option>`)}</select></label>
      <label>Citation<textarea rows="5" readonly data-citation-text></textarea></label>
      <p role="status" data-citation-status></p>
      <div class="reader-dialog-actions">
        <button type="button" data-copy-citation>Copy citation</button>
        <button type="button" class="quiet-action" data-copy-citation-link>Copy link</button>
        <form method="dialog"><button class="quiet-action">Done</button></form>
      </div>
    </dialog>` : ''}
  </div>`;
}
