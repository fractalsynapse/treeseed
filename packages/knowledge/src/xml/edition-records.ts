import type { Edition } from '../publishing-editions.ts';
import { xmlKey, type XmlRecord } from './format.ts';
import { transferRecord } from './transfer-format.ts';

export function editionRecords(editions: Edition[], collection?: { id: string; title: string }): XmlRecord[] {
  const pins = new Set(editions.map(edition => edition.id));
  const books = new Map(editions.map(edition => [edition.book_id, edition]));
  const records = [...books.values()].map(edition => transferRecord('book', edition.book_id,
    { id: edition.book_id, title: edition.title }, { title: edition.title }));
  const versions = editions.map(edition => {
    const related = edition.related && pins.has(edition.related) ? edition.related : null;
    return transferRecord('edition', edition.id, { ...edition, related }, {
      title: edition.title, markdown: edition.markdown, links: [
        { relation: 'book', target: xmlKey('book', edition.book_id) },
        ...(related ? [{ relation: 'related', target: xmlKey('edition', related) }] : []),
      ],
    });
  });
  return collection ? [transferRecord('collection', collection.id, { ...collection }, {
    title: collection.title,
    links: editions.map((edition, index) => ({ relation: 'edition', target: xmlKey('edition', edition.id), ordinal: index + 1 })),
  }), ...records, ...versions] : [...records, ...versions];
}
