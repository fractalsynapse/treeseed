import assert from 'node:assert/strict';
import test from 'node:test';
import { outlineFromEdition, outlineMarkdown, validateBookOutline } from '../src/book-outline.ts';
import { renderBookMarkdown } from '../src/reader.ts';

const chapter = '8b9943d5-9907-47c0-9ef2-c19813044f63';
const next = 'e9b2877f-f2c0-41ca-9338-0d58bd802537';
const section = '3bb71aa7-cf1b-4a3b-81ca-f68e27b2de20';

test('saved outlines preserve stable section identifiers after renaming and moving', () => {
  const text = 'Record the trail.\n\n```json\n{"trail":"north"}\n```';
  const input = { title: 'Orchard handbook', chapters: [
    { id: chapter, title: 'Set out', sections: [] },
    { id: next, title: 'Return', sections: [{ id: section, title: 'Update [the record]', notes: 'Private plan', markdown: text }] },
  ] };
  const markdown = outlineMarkdown(validateBookOutline(input));
  assert.doesNotMatch(markdown, /Private plan/);
  const rendered = renderBookMarkdown(markdown);
  assert.deepEqual(rendered.headings.map(heading => heading.id), [chapter, next, section]);
  assert.match(rendered.html, /class="token property"/);
  const revised = outlineFromEdition(input.title, markdown);
  const moved = revised.chapters[1]!.sections.pop()!;
  moved.title = 'A different name';
  revised.chapters[0]!.sections.push(moved);
  const final = renderBookMarkdown(outlineMarkdown(revised), 'edition-');
  assert.equal(moved.id, section);
  assert.deepEqual(final.headings.map(heading => heading.id), [chapter, section, next]);
  assert.match(final.html, new RegExp('id="edition-' + section + '"'));
  assert.equal(moved.markdown, text);
});

test('legacy book text and fenced marker examples remain readable', () => {
  const marker = '<!-- treeseed:section ' + section + ' -->';
  const source = 'A field note.\n\n# Start\n\n## Follow the path\n\nRead this.\n\n```text\n' + marker + '\n### Example\n```';
  const outline = validateBookOutline(outlineFromEdition('Legacy handbook', source));
  assert.match(outlineMarkdown(outline), /A field note/);
  assert.match(outlineMarkdown(outline), /Read this/);
  const result = renderBookMarkdown(source);
  assert.deepEqual(result.headings.map(heading => heading.id), ['start', 'follow-the-path']);
  assert.match(result.html, /&lt;!-- treeseed:section/);
});
