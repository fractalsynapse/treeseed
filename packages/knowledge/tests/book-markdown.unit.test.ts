import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderBookMarkdown } from '../src/reader.ts';
import { bookSections, compareSections, joinBookSections } from '../src/book-sections.ts';

test('the book reader creates durable unique section anchors and escapes authored HTML', () => {
  const { headings, html } = renderBookMarkdown('# Scope\n\n## Scope\n\n## Scope 2\n\n<script>alert(1)</script>');
  assert.deepEqual(headings.map((heading) => heading.id), ['scope', 'scope-2', 'scope-2-2']);
  for (const heading of headings) assert.ok(html.includes(`id="${heading.id}"`));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('<script>'));
});

test('section comparisons keep code headings in their block and retain unchanged heading syntax', () => {
  const base = 'Scope\n-----\n\nText.\n\n## Evidence\n\n```sh\n# retained comment\n```';
  assert.equal(joinBookSections(bookSections(base)), base);
  const candidate = 'Scope\n-----\n\nRevised text.\n\n## Follow-up\n\nCall the applicant.\n\n## Evidence\n\n```sh\n# retained comment\n```';
  assert.deepEqual(compareSections(base, candidate).map(({ label, kind }) => [label, kind]), [['Scope', 'Changed'], ['Follow-up', 'Added']]);
});
