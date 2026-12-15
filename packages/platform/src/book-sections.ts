import MarkdownIt from 'markdown-it';

const markdown = new MarkdownIt({ html: false, linkify: false });
export type BookSection = { heading: string; level: number; body: string; source?: { heading: string; level: number; text: string } };

export function bookSections(source: string): BookSection[] {
  const lines = source.split('\n');
  const starts = markdown.parse(source, {}).flatMap((token, index, tokens) => {
    if (token.type !== 'heading_open' || token.level !== 0 || !token.map) return [];
    return [{ heading: tokens[index + 1]?.content ?? '', level: Number(token.tag.slice(1)), start: token.map[0], body: token.map[1] }];
  });
  const preamble = lines.slice(0, starts[0]?.start ?? lines.length).join('\n').replace(/\n+$/g, '');
  return [
    ...(preamble || !starts.length ? [{ heading: '', level: 2, body: preamble }] : []),
    ...starts.map((section, index) => ({
      heading: section.heading, level: section.level,
      body: lines.slice(section.body, starts[index + 1]?.start ?? lines.length).join('\n').replace(/^\n+|\n+$/g, ''),
      source: { heading: section.heading, level: section.level, text: lines.slice(section.start, section.body).join('\n') },
    })),
  ];
}

export function joinBookSections(sections: BookSection[]) {
  return sections.map((section) => {
    if (!section.heading) return section.body.replace(/\n+$/g, '');
    const source = section.source;
    const heading = source?.heading === section.heading && source.level === section.level
      ? source.text : `${'#'.repeat(section.level)} ${section.heading}`;
    return `${heading}\n\n${section.body}`.replace(/\n+$/g, '');
  }).filter(Boolean).join('\n\n');
}

function namedSections(source: string) {
  if (!source) return [];
  const occurrences = new Map<string, number>();
  let number = 0;
  return bookSections(source).map((section) => {
    const count = (occurrences.get(section.heading) ?? 0) + 1;
    occurrences.set(section.heading, count);
    return { ...section, number: section.heading ? ++number : undefined, id: JSON.stringify([section.heading, count]), label: section.heading || 'Introduction' };
  });
}

export function compareSections(base: string, candidate: string) {
  const before = namedSections(base);
  const after = namedSections(candidate);
  const byId = new Map(before.map((section) => [section.id, section]));
  const nextIds = new Set(after.map((section) => section.id));
  const priorOrder = new Map(before.filter((section) => nextIds.has(section.id)).map((section, index) => [section.id, index]));
  let commonPosition = 0;
  const changes = after.flatMap((section) => {
    const previous = byId.get(section.id);
    if (!previous) return [{ label: section.label, kind: 'Added', before: '', after: section.body, beforeNumber: undefined, afterNumber: section.number }];
    const moved = priorOrder.get(section.id) !== commonPosition++;
    if (previous.body === section.body && !moved) return [];
    return [{ label: section.label, kind: previous.body === section.body ? 'Moved' : 'Changed', before: previous.body, after: section.body,
      beforeNumber: previous.number, afterNumber: section.number }];
  });
  for (const section of before) {
    if (!nextIds.has(section.id)) changes.push({ label: section.label, kind: 'Removed', before: section.body, after: '',
      beforeNumber: section.number, afterNumber: undefined });
  }
  return changes;
}
