import MarkdownIt from 'markdown-it';

const markdown = new MarkdownIt({ html: false, linkify: false });
const renderInline = markdown.renderer.renderInline.bind(markdown.renderer);
markdown.renderer.rules.softbreak = () => ' ';
markdown.renderer.rules.hardbreak = () => '<br>';

export type PassageAnchor = { sourceType: 'document' | 'argument'; sourceId: string; versionId: string;
  sectionId: string; start: number; end: number; quote: string };

function passageBlock(sectionId: string, start: number, html: string, id?: string, prefix = '') {
  const prefixLength = prefix ? ` data-reader-prefix-length="${prefix.length}"` : '';
  return `<span${id ? ` id="${markdown.utils.escapeHtml(id)}"` : ''} data-reader-section="${markdown.utils.escapeHtml(sectionId)}" data-reader-start="${start}"${prefixLength}>${prefix}${html}</span>`;
}

export function renderBookMarkdown(text: string, idPrefix = '', options: { sectionNumbers?: boolean; sectionAnchors?: ReadonlyMap<number, string> } = {}) {
  const tokens = markdown.parse(text, {});
  const headings: { id: string; title: string }[] = [];
  const displayPrefixes = new Map<number, string>();
  const repeats = new Map<string, number>();
  const used = new Set<string>();
  const bylawBook = /^#{1,6}\s+Article [IVXLCDM]+[.·\s]/im.test(text);
  for (const [index, token] of tokens.entries()) {
    if (token.type === 'heading_close' && token.tag === 'h1') token.tag = 'h2';
    const clause = bylawBook && token.type === 'paragraph_open' && token.level === 0
      ? /^\s*\*\*(\d+(?:\.\d+)+\s+[^\n]+?)\*\*/.exec(tokens[index + 1]?.content ?? '') : null;
    if (token.type !== 'heading_open' && !clause) continue;
    if (token.tag === 'h1') token.tag = 'h2';
    const title = clause ? clause[1].replace(/\.$/, '') : tokens[index + 1]?.children?.map((child) => child.content).join('') || 'Section';
    const key = title.normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').slice(0, 108).replace(/^-|-$/g, '') || 'section';
    let count = (repeats.get(key) ?? 0) + 1;
    let id = count > 1 ? `${key}-${count}` : key;
    while (used.has(id)) id = `${key}-${++count}`;
    used.add(id);
    repeats.set(key, count);
    token.attrSet('id', id);
    headings.push({ id, title });
    if (options.sectionNumbers && !clause) displayPrefixes.set(index + 1, `${headings.length}. `);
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
  const html = tokens.map((token, index) => {
    const position = positions.get(token);
    if (token.type === 'inline') {
      const inline = renderInline(token.children ?? [], markdown.options, {});
      const anchor = position?.id === initialId && position.start === 0 ? `${idPrefix}${initialId}` : undefined;
      return position ? passageBlock(position.id, position.start, inline, anchor, displayPrefixes.get(index)) : inline;
    }
    if (position) {
      const code = passageBlock(position.id, position.start, markdown.utils.escapeHtml(position.text));
      const language = markdown.utils.escapeHtml(token.info.trim().split(/\s+/)[0] ?? '');
      return `<pre><code${language ? ` class="language-${language}"` : ''}>${code}</code></pre>\n`;
    }
    if (idPrefix && token.attrGet('id') && (token.type === 'heading_open' || token.type === 'paragraph_open')) token.attrSet('id', `${idPrefix}${token.attrGet('id')}`);
    return renderer.rules[token.type]?.(tokens, index, markdown.options, {}, renderer)
      ?? renderer.renderToken(tokens, index, markdown.options);
  }).map((markup, index) => (anchorTokens.get(index)?.map(id => `<span id="${markdown.utils.escapeHtml(id)}"></span>`).join('') ?? '') + markup).join('');
  const sections = new Map([...sectionBlocks].map(([id, section]) => [id, section.parts.join('\n')]));
  const titles = new Map(headings.map(({ id, title }) => [id, title]));
  const passages = [...sections].map(([id, text]) => ({ id, text, title: titles.get(id) ?? 'Opening text' }));
  return { headings, sections, passages, initialId, html };
}

export function matchesReaderPassage(markdown: string, anchor: Pick<PassageAnchor, 'sectionId' | 'start' | 'end' | 'quote'>) {
  const section = renderBookMarkdown(markdown).sections.get(anchor.sectionId);
  if (section === undefined || anchor.start < 0 || anchor.end <= anchor.start) return false;
  const characters = [...section];
  return anchor.end <= characters.length && characters.slice(anchor.start, anchor.end).join('') === anchor.quote;
}
