import type { Edition } from '../edition.ts';
import { xmlKey } from './format.ts';
import type { KnowledgeFile } from './read.ts';
import { invalidTransfer, transferData } from './transfer-format.ts';

export const titleValid = (title: unknown): title is string => typeof title === 'string' && !!title.trim() && title.trim().length <= 160;
export const markdownValid = (text: unknown): text is string => typeof text === 'string' && !!text.trim() && text.length <= 2_000_000;

export type EditionImport = { editions: Edition[]; collections: { title: string; pins: string[] }[] };

export function readEditionImport(file: KnowledgeFile): EditionImport {
  if (file.profile === 'historical_knowledge') throw invalidTransfer('Use Restore backup for a Historical knowledge file.');
  const books = new Set<string>();
  const editions: Edition[] = [];
  const collections: EditionImport['collections'] = [];
  for (const part of file.records) {
    const row = transferData(part);
    const id = part.props.id!;
    if (!titleValid(row.title)) throw invalidTransfer();
    if (part.props.kind === 'book') books.add(id);
    else if (part.props.kind === 'edition') {
      if (!markdownValid(row.markdown) || typeof row.book_id !== 'string' || !Number.isSafeInteger(row.number) || Number(row.number) < 1 ||
        (row.related !== null && typeof row.related !== 'string')) throw invalidTransfer();
      editions.push({ id, book_id: row.book_id, number: Number(row.number), title: row.title, markdown: row.markdown, related: row.related });
    } else if (part.props.kind === 'collection') {
      const links = part.children.filter(child => child.name === 'link');
      if (!links.length || links.some((link, index) => link.props.relation !== 'edition' || Number(link.props.ordinal) !== index + 1)) {
        throw invalidTransfer('The collection has an invalid edition order.');
      }
      collections.push({ title: row.title, pins: links.map(link => link.props.target!) });
    } else throw invalidTransfer();
  }
  const pins = new Set(editions.map(edition => edition.id));
  if (!editions.length || new Set(editions.map(edition => JSON.stringify([edition.book_id, edition.number]))).size !== editions.length ||
    editions.some(edition => !books.has(edition.book_id) || (edition.related && !pins.has(edition.related)))) throw invalidTransfer();
  const editionKeys = new Map(editions.map(edition => [xmlKey('edition', edition.id), edition]));
  for (const collection of collections) {
    const selected = collection.pins.map(key => editionKeys.get(key));
    if (selected.some(edition => !edition) || new Set(selected.map(edition => edition!.book_id)).size !== selected.length) throw invalidTransfer();
    collection.pins = selected.map(edition => edition!.id);
  }
  return { editions, collections };
}
