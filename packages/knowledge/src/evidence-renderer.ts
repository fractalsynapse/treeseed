import { html, raw } from 'hono/html';
import { evidenceKey, privateEvidenceMarker, readEvidenceLink, type ReaderEvidence } from './evidence-links.ts';

type InlineToken = {
  type: string; content: string;
  attrGet(name: string): string | number | null;
};

export function evidenceRenderer(prefix: string, records: Readonly<Record<string, ReaderEvidence>> | undefined) {
  const citations = new Map<string, { id: string; source: Extract<ReaderEvidence, { type: 'citation' }> }[]>();
  let counter = 0;

  function inline<T extends InlineToken>(children: T[], section: string) {
    const result: T[] = [];
    for (let index = 0; index < children.length; index++) {
      const token = children[index]!;
      const href = token.type === 'link_open' ? String(token.attrGet('href') ?? '') : '';
      const placement = readEvidenceLink(href);
      if (!placement && href !== privateEvidenceMarker) { result.push(token); continue; }
      const labels: string[] = [];
      while (index + 1 < children.length && children[index + 1]!.type !== 'link_close') labels.push(children[++index]!.content);
      if (children[index + 1]?.type === 'link_close') index++;
      const evidence = placement && records?.[evidenceKey(placement)];
      const label = labels.join('') || (evidence && evidence.title) || 'Reference';
      let output = html`<span class="evidence-unavailable">${label}</span>`;
      if (placement && evidence && evidence.type === 'citation') {
        const number = ++counter;
        const id = prefix + 'source-' + placement.id;
        const entries = citations.get(section) ?? [];
        entries.push({ id, source: evidence });
        citations.set(section, entries);
        output = html`<sup class="section-citation"><a href="#${id}" aria-label="Reference ${number}, ${evidence.title}">${number}</a></sup>`;
      } else if (placement && evidence && evidence.type === 'file' && evidence.url) {
        const content = evidence.kind === 'image'
          ? html`<img loading="lazy" src="${evidence.url}" alt="${placement.alt || evidence.description || label}">`
          : evidence.kind === 'video' ? html`<video src="${evidence.url}" aria-label="${label}" controls preload="metadata"></video>`
            : html`<a href="${evidence.url}">${label}</a>`;
        output = html`<span class="section-multimedia ${evidence.kind}">${content}
          ${placement.caption ? html`<span class="section-caption">${placement.caption}</span>` : ''}</span>`;
      }
      const embedded = Object.assign(Object.create(Object.getPrototypeOf(token)), token, { type: 'html_inline', content: String(output) }) as T;
      result.push(embedded);
    }
    return result;
  }

  function bibliography(section: string, renderExcerpt: (text: string) => string) {
    const entries = citations.get(section);
    if (!entries?.length) return '';
    const start = counter - entries.length + 1;
    return String(html`<aside class="section-bibliography" aria-label="Section references"><h3>References</h3><ol start="${start}">
      ${entries.map(({ id, source }) => html`<li id="${id}" tabindex="-1">
        ${source.url ? html`<a href="${source.url}">${source.title}</a>` : html`<strong>${source.title}</strong>`}
        ${source.attribution ? ' · ' + source.attribution : ''} · ${source.location}
        ${source.excerpt ? html`<blockquote>${raw(renderExcerpt(source.excerpt))}</blockquote>` : ''}
      </li>`)}</ol></aside>`);
  }
  return { inline, bibliography };
}
