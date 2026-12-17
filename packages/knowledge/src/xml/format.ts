import { createHash } from 'node:crypto';
import type { Json } from '../../../runtime/src/digest.ts';

export type XmlProfile = 'current_edition' | 'historical_knowledge' | 'template';
export type XmlField = { name: string; value: Json };
export type XmlLink = { relation: string; target: string; ordinal?: number };
export type XmlRecord = {
  key: string; kind: string; id: string; title?: string; markdown?: string;
  ordinal?: number; digest?: string; fields?: XmlField[]; links?: XmlLink[]; citation?: string; children?: XmlRecord[];
};

const invalidXml = /[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
export const xmlKey = (kind: string, id: string) =>
  'k_' + createHash('sha256').update(JSON.stringify([kind, id])).digest('hex');

export function xmlText(value: string): string {
  if (invalidXml.test(value)) throw new Error('The XML text contains a character that requires encoding.');
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('\r', '&#xD;').replaceAll('"', '&quot;');
}

const xmlAttribute = (value: string) => xmlText(value).replaceAll('\n', '&#xA;').replaceAll('\t', '&#x9;');
const attribute = (name: string, value: string) => ` ${name}="${xmlAttribute(value)}"`;
const field = (name: string, value: Json) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const encoded = invalidXml.test(text);
  const encoding = encoded ? 'utf8-base64' : typeof value === 'string' ? 'text' : 'json';
  return `<field${attribute('name', name)} encoding="${encoding}">${encoded ? Buffer.from(text).toString('base64') : xmlText(text)}</field>`;
};

function* recordXml(record: XmlRecord): Generator<string> {
  yield `<record${attribute('key', record.key)}${attribute('kind', record.kind)}${attribute('id', record.id)}`;
  if (record.digest !== undefined) yield attribute('digest', record.digest);
  if (record.ordinal !== undefined) yield attribute('ordinal', String(record.ordinal));
  yield '>\n';
  if (record.title !== undefined && !invalidXml.test(record.title)) yield `<title>${xmlText(record.title)}</title>\n`;
  if (record.markdown !== undefined && !invalidXml.test(record.markdown)) yield `<markdown>${xmlText(record.markdown)}</markdown>\n`;
  if (record.title !== undefined && invalidXml.test(record.title)) yield field('title', record.title) + '\n';
  if (record.markdown !== undefined && invalidXml.test(record.markdown)) yield field('markdown', record.markdown) + '\n';
  for (const item of record.fields ?? []) yield field(item.name, item.value) + '\n';
  for (const link of record.links ?? []) {
    yield `<link${attribute('relation', link.relation)}${attribute('target', link.target)}`;
    if (link.ordinal !== undefined) yield attribute('ordinal', String(link.ordinal));
    yield '/>\n';
  }
  if (record.citation) yield `<citation>${xmlText(record.citation)}</citation>\n`;
  for (const child of record.children ?? []) yield* recordXml(child);
  yield '</record>\n';
}

export function* xmlRecords(records: Iterable<XmlRecord>) {
  for (const record of records) yield* recordXml(record);
}

export type XmlFormat = { namespace: string; version: number };

export function* xmlHeader(format: XmlFormat, snapshot: { id: string; profile: XmlProfile; asOf: string }, source: string) {
  yield '<?xml version="1.0" encoding="UTF-8"?>\n';
  yield `<knowledge xmlns="${format.namespace}" version="${format.version}"${attribute('profile', snapshot.profile)}`;
  yield `${attribute('snapshotId', snapshot.id)}${attribute('asOf', snapshot.asOf)}>\n`;
  yield `<source>${xmlText(source)}</source>\n`;
}

export function* knowledgeXml(format: XmlFormat, snapshot: { id: string; profile: XmlProfile; asOf: string }, source: string, records: Iterable<XmlRecord>) {
  yield* xmlHeader(format, snapshot, source);
  yield* xmlRecords(records);
  yield '</knowledge>\n';
}

export function recordCounts(records: Iterable<XmlRecord>) {
  const counts = new Map<string, number>();
  function visit(group: Iterable<XmlRecord>) {
    for (const record of group) {
      counts.set(record.kind, (counts.get(record.kind) ?? 0) + 1);
      if (record.links?.length) counts.set('relationship', (counts.get('relationship') ?? 0) + record.links.length);
      visit(record.children ?? []);
    }
  }
  visit(records);
  return [...counts].sort(([left], [right]) => left.localeCompare(right, 'en')).map(([kind, count]) => ({ kind, count }));
}
