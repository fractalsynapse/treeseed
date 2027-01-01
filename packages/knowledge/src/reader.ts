import Prism from 'prismjs';
import 'prismjs/components/prism-json.js';
import 'prismjs/components/prism-typescript.js';
import type { ReaderEvidence } from './evidence-links.ts';
import { evidenceRenderer } from './evidence-renderer.ts';
import { bookMarkdownParser, readOutlineMarker } from './book-outline-markdown.ts';

const markdown = bookMarkdownParser();
const renderInline = markdown.renderer.renderInline.bind(markdown.renderer);
markdown.renderer.rules.softbreak = () => ' ';
markdown.renderer.rules.hardbreak = () => '<br>';

const codeLanguages: Record<string, Prism.Grammar> = {
  js: Prism.languages.javascript!, javascript: Prism.languages.javascript!,
  ts: Prism.languages.typescript!, typescript: Prism.languages.typescript!,
  json: Prism.languages.json!, html: Prism.languages.markup!, css: Prism.languages.css!,
};

function codeMarkup(code: string, language: string) {
  const grammar = Object.hasOwn(codeLanguages, language) ? codeLanguages[language] : undefined;
  return grammar && code.length <= 16_000 ? Prism.highlight(code, grammar, language) : markdown.utils.escapeHtml(code);
}

export type PassageAnchor = { sectionId: string; start: number; end: number; quote: string };

export type ReaderOptions = {
  sectionNumbers?: boolean;
  selectedSection?: string;
  evidence?: Readonly<Record<string, ReaderEvidence>>;
  sectionAnchors?: ReadonlyMap<number, string>;
  paragraphHeading?(paragraph: string): string | undefined;
};

function passageBlock(sectionId: string, start: number, html: string, id?: string, prefix = '') {
  const prefixLength = prefix ? ` data-reader-prefix-length="${prefix.length}"` : '';
  return `<span${id ? ` id="${markdown.utils.escapeHtml(id)}"` : ''} data-reader-section="${markdown.utils.escapeHtml(sectionId)}" data-reader-start="${start}"${prefixLength}>${prefix}${html}</span>`;
}

export function renderBookMarkdown(text: string, idPrefix = '', options: ReaderOptions = {}) {
  const tokens = markdown.parse(text, {});
  const headings: { id: string; title: string }[] = [];
  const displayPrefixes = new Map<number, string>();
  const repeats = new Map<string, number>();
  const used = new Set<string>();
  for (const [index, token] of tokens.entries()) {
    if (token.type === 'heading_close' && token.tag === 'h1') token.tag = 'h2';
    const paragraphTitle = token.type === 'paragraph_open' && token.level === 0
      ? options.paragraphHeading?.(tokens[index + 1]?.content ?? '') : undefined;
    if (token.type !== 'heading_open' && !paragraphTitle) continue;
    if (token.tag === 'h1') token.tag = 'h2';
    const title = paragraphTitle || tokens[index + 1]?.children?.map((child) => child.content).join('') || 'Section';
    const key = title.normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').slice(0, 108).replace(/^-|-$/g, '') || 'section';
    let count = (repeats.get(key) ?? 0) + 1;
    const prior = tokens[index - 1];
    const anchor = prior?.type === 'book_outline_marker' ? readOutlineMarker(prior.content)?.[2] : undefined;
    let id = anchor && !used.has(anchor) ? anchor : count > 1 ? `${key}-${count}` : key;
    while (used.has(id)) id = `${key}-${++count}`;
    used.add(id);
    repeats.set(key, count);
    token.attrSet('id', id);
    headings.push({ id, title });
    if (options.sectionNumbers && !paragraphTitle) displayPrefixes.set(index + 1, `${headings.length}. `);
  }
  let current = 'start';
  while (used.has(current)) current = `-${current}`;
  const initialId = current;
  const sectionBlocks = new Map<string, { parts: string[]; length: number }>();
  const positions = new Map<(typeof tokens)[number], { id: string; start: number; text: string }>();
  for (const token of tokens) {
    if (token.type === 'heading_open' || token.type === 'paragraph_open') current = String(token.attrGet('id') ?? current);
    const text = token.type === 'inline' ? token.children?.map((child) => {
      if (child.type === 'hardbreak') return '\n';
      if (child.type === 'softbreak') return ' ';
      return child.type === 'text' || child.type === 'code_inline' ? child.content : '';
    }).join('') ?? '' : ['fence', 'code_block'].includes(token.type) ? token.content.replace(/\n$/, '') : '';
    if (!text) continue;
    const section = sectionBlocks.get(current) ?? { parts: [], length: 0 };
    positions.set(token, { id: current, start: section.length, text });
    section.parts.push(text);
    section.length += [...text].length + 1;
    sectionBlocks.set(current, section);
  }
  const renderer = markdown.renderer;
  const evidence = evidenceRenderer(idPrefix, options.evidence);
  let active = initialId;
  const sources = (): string => evidence.bibliography(active, text =>
    // There are no nested evidence links or DOM identifiers in a source excerpt.
    renderBookMarkdown(text).html.replace(/ id="[^"]+"/g, ''));
  const anchorTokens = new Map<number, string[]>();
  if (options.sectionAnchors) {
    const anchors = [...options.sectionAnchors.entries()].sort((a, b) => a[0] - b[0]);
    let next = 0;
    for (const [index, token] of tokens.entries()) {
      if (token.level !== 0 || !token.map) continue;
      while (anchors[next]?.[0] <= token.map[0]) {
        const ids = anchorTokens.get(index) ?? [];
        ids.push(anchors[next++][1]);
        anchorTokens.set(index, ids);
      }
    }
  }
  let selectedStart = options.selectedSection === initialId ? 0 : undefined;
  let selectedEnd: number | undefined;
  let incomingReferences = 0;
  let selectedReferences = '';
  const rendered = tokens.map((token, index) => {
    const position = positions.get(token);
    if (token.type === 'inline') {
      const inline = renderInline(evidence.inline(token.children ?? [], position?.id ?? active), markdown.options, {});
      const anchor = position?.id === initialId && position.start === 0 ? `${idPrefix}${initialId}` : undefined;
      return position ? passageBlock(position.id, position.start, inline, anchor, displayPrefixes.get(index)) : inline;
    }
    if (position) {
      const language = token.info.trim().split(/\s+/)[0] ?? '';
      const code = passageBlock(position.id, position.start, codeMarkup(position.text, language));
      return `<pre><code${language ? ` class="language-${markdown.utils.escapeHtml(language)}"` : ''}>${code}</code></pre>\n`;
    }
    const heading = String(token.attrGet('id') ?? '');
    const transition = heading && (token.type === 'heading_open' || token.type === 'paragraph_open');
    const references = transition ? sources() : '';
    if (transition) {
      if (options.selectedSection && token.level === 0) {
        if (selectedStart !== undefined && selectedEnd === undefined) {
          selectedEnd = index;
          selectedReferences = references;
        }
        if (heading === options.selectedSection) {
          selectedStart = index;
          selectedEnd = undefined;
          incomingReferences = references.length;
        }
      }
      active = heading;
      if (idPrefix) token.attrSet('id', idPrefix + heading);
    }
    return references + (renderer.rules[token.type]?.(tokens, index, markdown.options, {}, renderer)
      ?? renderer.renderToken(tokens, index, markdown.options));
  }).map((markup, index) => (anchorTokens.get(index)?.map(id => `<span id="${markdown.utils.escapeHtml(id)}"></span>`).join('') ?? '') + markup);
  const remainder = sources();
  const html = rendered.join('') + remainder;
  const selectedHtml = selectedStart === undefined ? undefined
    : rendered.slice(selectedStart, selectedEnd).join('').slice(incomingReferences) +
      (selectedEnd === undefined ? remainder : selectedReferences);
  const sections = new Map([...sectionBlocks].map(([id, section]) => [id, section.parts.join('\n')]));
  const titles = new Map(headings.map(({ id, title }) => [id, title]));
  const passages = [...sections].map(([id, text]) => ({ id, text, title: titles.get(id) ?? 'Opening text' }));
  return { headings, sections, passages, initialId, html, selectedHtml };
}

export function matchesReaderPassage(markdown: string, anchor: PassageAnchor, options: ReaderOptions = {}) {
  const section = renderBookMarkdown(markdown, '', options).sections.get(anchor.sectionId);
  if (section === undefined || anchor.start < 0 || anchor.end <= anchor.start) return false;
  const characters = [...section];
  return anchor.end <= characters.length && characters.slice(anchor.start, anchor.end).join('') === anchor.quote;
}
