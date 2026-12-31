import { bookMarkdownParser } from './book-outline-markdown.ts';

export type EvidencePlacement = { id: string; revision: string; sourceRevision?: string; label: string; alt?: string; caption?: string };
export type ReaderEvidence =
  | { type: 'file'; kind: 'image' | 'video' | 'download'; title: string; url?: string; description?: string }
  | { type: 'citation'; title: string; attribution?: string; location: string; url?: string; excerpt?: string };

const prefix = '/work/evidence/placement/';
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const locator = new RegExp('^(' + uuid + ')/(' + uuid + ')$');
const parser = bookMarkdownParser();
const encoded = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g,
  char => '%' + char.charCodeAt(0).toString(16).toUpperCase());

export function readEvidenceLink(href: string) {
  if (!href.startsWith(prefix)) return;
  const tail = href.slice(prefix.length);
  const at = tail.indexOf('?');
  const match = locator.exec(at < 0 ? tail : tail.slice(0, at));
  if (!match) return;
  const params = new URLSearchParams(at < 0 ? '' : tail.slice(at + 1));
  const source = params.get('source');
  if (source && !locator.test(source + '/' + source)) return;
  const alt = params.get('alt')?.slice(0, 400) || undefined;
  const caption = params.get('caption')?.slice(0, 400) || undefined;
  return { id: match[1]!, revision: match[2]!, ...(source && { sourceRevision: source }), ...(alt && { alt }), ...(caption && { caption }) };
}

export function writeEvidenceLink(item: EvidencePlacement) {
  const params: string[] = [];
  if (item.sourceRevision) params.push('source=' + encoded(item.sourceRevision));
  if (item.alt) params.push('alt=' + encoded(item.alt));
  if (item.caption) params.push('caption=' + encoded(item.caption));
  const query = params.length ? '?' + params.join('&') : '';
  const label = item.label.replace(/[\\\[\]]/g, '\\$&');
  return '[' + label + '](' + prefix + item.id + '/' + item.revision + query + ')';
}

export function evidencePlacements(markdown: string): EvidencePlacement[] {
  const found: EvidencePlacement[] = [];
  if (!markdown.includes(prefix)) return found;
  for (const token of parser.parse(markdown, {})) {
    const children = token.children ?? [];
    for (let index = 0; index < children.length; index++) {
      const child = children[index]!;
      if (child.type !== 'link_open') continue;
      const item = readEvidenceLink(String(child.attrGet('href') ?? ''));
      if (!item) continue;
      const label: string[] = [];
      for (let offset = index + 1; offset < children.length && children[offset]!.type !== 'link_close'; offset++) {
        label.push(children[offset]!.content);
      }
      found.push({ ...item, label: label.join('').trim() });
    }
  }
  return found;
}

export function replaceEvidenceMarker(markdown: string, id: string, replacement: string) {
  const begin = markdown.indexOf(prefix + id + '/');
  if (begin < 0 || !evidencePlacements(markdown).some(item => item.id === id)) return;
  const links = /\[(?:[^\\\[\]\n]|\\.)*\]\(\s*<?([^\s>)]+)>?(?:\s+"(?:[^"\\]|\\.)*")?\s*\)/g;
  const found = [...markdown.matchAll(links)].filter(match => match[1] && readEvidenceLink(match[1])?.id === id);
  if (found.length !== 1) return;
  const match = found[0]!;
  return markdown.slice(0, match.index) + replacement + markdown.slice(match.index + match[0].length);
}

const managedDestination = new RegExp('(?<![\\w/.-])' + prefix + uuid + '/' + uuid + '(?:\\?[^\\s<>()"\']*)?', 'g');
export const privateEvidenceMarker = '#treeseed-private-evidence';

export function rewriteEvidenceDestinations(markdown: string, replace: (url: string, key: string) => string) {
  if (!markdown.includes(prefix)) return markdown;
  return markdown.replace(managedDestination, url => {
    const placement = readEvidenceLink(url);
    return placement ? replace(url, evidenceKey(placement)) : url;
  });
}

export const evidenceKey = (item: Pick<EvidencePlacement, 'revision' | 'sourceRevision'>) => item.revision + ':' + (item.sourceRevision ?? '');

export function mediaKind(mime: string) {
  return mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : 'download';
}
