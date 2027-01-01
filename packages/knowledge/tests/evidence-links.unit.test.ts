import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { evidenceKey, evidencePlacements, replaceEvidenceMarker, writeEvidenceLink } from '../src/evidence-links.ts';
import { renderBookMarkdown } from '../src/reader.ts';
import { readMedia } from '../src/evidence-input.ts';

test('a managed replacement keeps its position and round trips punctuation in display details', () => {
  const item = { id: randomUUID(), revision: randomUUID(), label: 'Orchard [reference]', alt: 'Gate (east', caption: 'Taken at 8 & 9.' };
  const link = writeEvidenceLink(item);
  const manuscript = 'Keep this text. ' + link + ' Keep the rest.';
  assert.deepEqual(evidencePlacements(manuscript), [item]);
  const next = { ...item, revision: randomUUID() };
  assert.equal(replaceEvidenceMarker(manuscript, item.id, writeEvidenceLink(next)),
    'Keep this text. ' + writeEvidenceLink(next) + ' Keep the rest.');
  assert.equal(evidencePlacements('```md\n' + link + '\n```').length, 0);
});

test('citations are section links and media visibility comes from the authorized edition projection', () => {
  const reference = { id: randomUUID(), revision: randomUUID(), sourceRevision: randomUUID(), label: 'Review note' };
  const image = { id: randomUUID(), revision: randomUUID(), label: 'Map' };
  const markdown = '## Field notes\n\nRead this ' + writeEvidenceLink(reference) + '\n\n' + writeEvidenceLink(image);
  const view = renderBookMarkdown(markdown, 'book-', { evidence: {
    [evidenceKey(reference)]: { type: 'citation', title: 'Published notes', location: 'Page 7', url: 'https://example.org/notes#seven' },
    [evidenceKey(image)]: { type: 'file', kind: 'image', title: 'Map' },
  } }).html;
  assert.match(view, /section-citation.*href="#book-source-/);
  assert.match(view, /Published notes<\/a>\s+· Page 7/);
  assert.doesNotMatch(view, /<img|\/work\/media/);
  assert.throws(() => readMedia({ filename: 'image.png', mime: 'image/png' }, Buffer.from('<svg/>')), /Choose a PNG/);
});
