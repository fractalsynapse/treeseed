import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchesReaderPassage, renderBookMarkdown, type ReaderOptions } from '../src/reader.ts';

test('Markdown uses ordinary headings unless a reader supplies a paragraph heading convention', () => {
  const source = '# Article I. Scope\n\n**1.1 Access.** A😀\n\n## Other';
  assert.deepEqual(renderBookMarkdown(source).headings.map(({ id }) => id), ['article-i-scope', 'other']);

  const options: ReaderOptions = {
    paragraphHeading: paragraph => paragraph.startsWith('**1.1 Access.**') ? 'Access' : undefined,
  };
  const rendered = renderBookMarkdown(source, 'read-', options);
  assert.deepEqual(rendered.headings.map(({ id }) => id), ['article-i-scope', 'access', 'other']);
  assert.match(rendered.html, /<p id="read-access">/);
  const anchor = { sectionId: 'access', start: 13, end: 14, quote: '😀' };
  assert.ok(matchesReaderPassage(source, anchor, options));
  assert.equal(matchesReaderPassage(source, anchor), false);
});
