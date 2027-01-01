import { randomUUID } from 'node:crypto';
import { PublishingError, recordId, titleText } from '../../runtime/src/record-input.ts';
import { bookMarkdownParser, readOutlineMarker } from './book-outline-markdown.ts';

export type DraftSection = { id: string; title: string; notes: string; markdown: string };
export type DraftChapter = { id: string; title: string; sections: DraftSection[] };
export type BookOutline = { title: string; chapters: DraftChapter[] };

const parser = bookMarkdownParser();
const maxDocument = 2_000_000;
const invalid = () => new PublishingError(400, 'Check the book title, chapter order, and section text.');

function text(value: unknown) {
  if (typeof value !== 'string' || /[\r\n\u0000]/.test(value)) throw invalid();
  return titleText(value);
}

export function validateBookOutline(input: unknown): BookOutline {
  if (!input || typeof input !== 'object') throw invalid();
  const { title, chapters } = input as BookOutline;
  if (!Array.isArray(chapters) || chapters.length > 100) throw invalid();
  const seen = new Set<string>();
  const stable = (id: string) => {
    if (seen.has(id)) throw invalid();
    seen.add(recordId(id));
    return id;
  };
  let sections = 0;
  let notesSize = 0;
  const outline = { title: text(title), chapters: chapters.map(chapter => {
    if (!chapter || !Array.isArray(chapter.sections) || (sections += chapter.sections.length) > 500) throw invalid();
    return { id: stable(chapter.id), title: text(chapter.title), sections: chapter.sections.map((section: DraftSection) => {
      if (!section || typeof section.markdown !== 'string' || typeof section.notes !== 'string' ||
        section.markdown.length > maxDocument || section.notes.length > 262_144 ||
        section.markdown.includes('\0') || section.notes.includes('\0') || (notesSize += section.notes.length) > maxDocument ||
        parser.parse(section.markdown, {}).some(token => token.type === 'book_outline_marker')) throw invalid();
      return { id: stable(section.id), title: text(section.title), notes: section.notes, markdown: section.markdown };
    }) };
  }) };
  const markdown = outlineMarkdown(outline);
  if (markdown.length > maxDocument) throw invalid();
  if (parser.parse(markdown, {}).filter(token => token.type === 'book_outline_marker').length !== chapters.length + sections) {
    throw new PublishingError(400, 'Close any unfinished Markdown code block before the end of a section.');
  }
  return outline;
}

const trimBlankLines = (value: string) => value.replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, '');
const escapeHeading = (title: string) => title.replace(/[\\`*_{}[\]()#+.!<>|]/g, '\\$&');
export function outlineMarkdown(outline: BookOutline) {
  return outline.chapters.flatMap(chapter => [
    '<!-- treeseed:chapter ' + chapter.id + ' -->\n## ' + escapeHeading(chapter.title),
    ...chapter.sections.map(section => '<!-- treeseed:section ' + section.id + ' -->\n### ' + escapeHeading(section.title) +
      (section.markdown.trim() ? '\n\n' + trimBlankLines(section.markdown) : '')),
  ]).join('\n\n');
}

function headingText(token: ReturnType<typeof parser.parse>[number] | undefined) {
  return token?.children?.map(child => child.type === 'softbreak' ? ' ' : child.content).join('').trim() || 'Section';
}

export function outlineFromEdition(title: string, markdown: string): BookOutline {
  const tokens = parser.parse(markdown, {});
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const headings = tokens.flatMap((token, index) => {
    if (token.type !== 'heading_open' || token.level || !token.map) return [];
    const before = tokens[index - 1];
    const marker = before?.type === 'book_outline_marker' && readOutlineMarker(before.content);
    return [{ title: headingText(tokens[index + 1]), level: Number(token.tag.slice(1)), start: marker ? before!.map![0] : token.map[0],
      end: token.map[1], marker: marker || undefined }];
  });
  const structured = headings.some(heading => heading.marker?.[1] === 'chapter');
  const chapterLevel = Math.min(...headings.map(heading => heading.level));
  const split = headings.filter(heading => structured ? heading.marker : heading.level <= chapterLevel + 1);
  const chapters: DraftChapter[] = [];
  let chapter: DraftChapter | undefined;
  const addChapter = (name: string, id: string = randomUUID()) => {
    chapter = { id, title: name.slice(0, 160), sections: [] };
    chapters.push(chapter);
    return chapter;
  };
  function addSection(name: string, value: string, id: string = randomUUID()) {
    (chapter ?? addChapter('Opening')).sections.push({ id, title: name.slice(0, 160), notes: '', markdown: value });
  }
  const opening = trimBlankLines(lines.slice(0, split[0]?.start ?? lines.length).join('\n'));
  if (opening) addSection('Opening text', opening);
  for (const [index, heading] of split.entries()) {
    const content = trimBlankLines(lines.slice(heading.end, split[index + 1]?.start ?? lines.length).join('\n'));
    if (structured ? heading.marker?.[1] === 'chapter' : heading.level === chapterLevel) {
      addChapter(heading.title, heading.marker?.[2]);
      if (content) addSection('Overview', content);
    } else {
      addSection(heading.title, content, heading.marker?.[2]);
    }
  }
  // Extremely large legacy outlines are kept as one editable document rather than dropping sections.
  if (chapters.length > 100 || chapters.reduce((total, item) => total + item.sections.length, 0) > 500) {
    return { title, chapters: [{ id: randomUUID(), title: 'Contents', sections: [{ id: randomUUID(), title: 'Book text', notes: '', markdown }] }] };
  }
  return { title, chapters };
}
