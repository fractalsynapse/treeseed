import assert from 'node:assert/strict';
import { test } from 'node:test';
import { knowledgeXml, recordCounts, xmlKey, type XmlRecord } from '../src/xml/format.ts';
import { publishingXmlFormat } from '../src/xml/transfer-format.ts';

test('knowledge XML keeps original Markdown line endings and escapes content and typed links', () => {
  const edition = xmlKey('edition', 'v1');
  const records: XmlRecord[] = [{ id: 'a', key: xmlKey('document', 'a'), kind: 'document', title: 'B & C',
    links: [{ relation: 'has_edition', target: edition }],
    children: [{ id: 'v1', key: edition, kind: 'edition', markdown: '## Test\r\n\n<b> & ]]> 🌱\n' }] }];
  const xml = [...knowledgeXml(publishingXmlFormat, { id: 'xml_1', asOf: '2026-12-13T15:30:00Z', profile: 'current_edition' }, 'Te&am', records)].join('');
  assert.match(xml, /<source>Te&amp;am<\/source>/);
  assert.match(xml, /<title>B &amp; C<\/title>/);
  assert.ok(xml.includes('<markdown>## Test&#xD;\n\n&lt;b&gt; &amp; ]]&gt; 🌱\n</markdown>'));
  assert.ok(xml.includes(`<link relation="has_edition" target="${edition}"/>`));
  assert.deepEqual(recordCounts(records), [{ kind: 'document', count: 1 }, { kind: 'edition', count: 1 }, { kind: 'relationship', count: 1 }]);
});

test('byte-sensitive Markdown is encoded when XML 1.0 cannot preserve a literal value', () => {
  const markdown = 'original\u0000text';
  const xml = [...knowledgeXml(publishingXmlFormat, { id: 'xml_2', asOf: '2026-12-13T15:30:00Z', profile: 'current_edition' }, 'Team', [
    { id: 'a', key: xmlKey('edition', 'a'), kind: 'edition', markdown },
  ])].join('');
  assert.ok(xml.includes(`<field name="markdown" encoding="utf8-base64">${Buffer.from(markdown).toString('base64')}</field>`));
});

test('the template reader rejects external declarations and dangling relations', async () => {
  const { readKnowledgeFile } = await import('../src/xml/read.ts');
  const read = (text: string) => readKnowledgeFile(new Blob([text]).stream(), publishingXmlFormat, ['template']);
  const good = [...knowledgeXml(publishingXmlFormat, { id: 'foo', profile: 'template', asOf: '2026-12-13T15:30:00Z' }, 'Publishing workspace', [
    { id: 'article', key: 'x_article', kind: 'section', markdown: '## Title\r\nWords' },
  ])].join('');
  assert.equal((await read(good)).source, 'Publishing workspace');
  await assert.rejects(read(good.replace('<knowledge ', '<!DOCTYPE knowledge [<!ENTITY external SYSTEM "urn:unread">]><knowledge ')), /valid|invalid/i);
  await assert.rejects(read(good.replace('</record>', '<markdown>Ambiguous</markdown></record>')), /valid|invalid/i);
  await assert.rejects(read(good.replace('</knowledge>', '<record key="new" id="article" kind="section"/></knowledge>')), /valid|invalid/i);
  await assert.rejects(read(good.replace('</record>', '<link relation="to" target="missing"/></record>')), /valid|invalid/i);
});
