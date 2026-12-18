import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { insertDocument, insertEdition } from '../../knowledge/src/documents.ts';
import type { Edition } from '../../knowledge/src/publishing-editions.ts';
import { xmlKey, type XmlRecord } from '../../knowledge/src/xml/format.ts';
import type { KnowledgeFile } from '../../knowledge/src/xml/read.ts';
import { invalidTransfer, transferData, transferRecord } from '../../knowledge/src/xml/transfer-format.ts';
import { standaloneWorkspaceId as workspace } from '../../workspace/src/working-groups.ts';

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

const titleValid = (title: unknown): title is string => typeof title === 'string' && !!title.trim() && title.trim().length <= 160;
const markdownValid = (text: unknown): text is string => typeof text === 'string' && !!text.trim() && text.length <= 2_000_000;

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

export function markdownImport(title: string, markdown: string): Edition[] {
  if (!titleValid(title) || !markdownValid(markdown)) throw invalidTransfer('Enter a title and choose a non-empty Markdown file up to two million characters.');
  return [{ id: randomUUID(), book_id: randomUUID(), number: 1, title: title.trim(), markdown, related: null }];
}

export async function importEditions(db: PoolClient, actor: Actor, group: string, { editions, collections }: EditionImport) {
  const ids = new Map(editions.map(edition => [edition.id, randomUUID()]));
  const books = new Map<string, { id: string; parent: string | null }>();
  for (const edition of [...editions].sort((left, right) => left.number - right.number)) {
    let book = books.get(edition.book_id);
    if (!book) {
      book = { id: randomUUID(), parent: null };
      books.set(edition.book_id, book);
      await insertDocument(db, { id: book.id, workspaceId: workspace, kind: 'book', title: edition.title, teamId: group, visibility: 'team' });
    }
    const id = ids.get(edition.id)!;
    await insertEdition(db, { id, documentId: book.id, base: book.parent, authorId: actor.id, now: new Date(),
      content: { title: edition.title, bodyMarkdown: edition.markdown, related: edition.related ? ids.get(edition.related) : null } });
    book.parent = id;
  }
  const created: { id: string; title: string }[] = [];
  for (const collection of collections) {
    const id = randomUUID();
    const stem = collection.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60).replace(/-$/, '') || 'collection';
    const slug = `${stem}-${id}`;
    await db.query('INSERT INTO tree_collections (id,group_id,slug,title) VALUES ($1,$2,$3,$4)', [id, group, slug, collection.title]);
    await db.query('INSERT INTO tree_imported_collection_pins (collection_id,editions) VALUES ($1,$2)',
      [id, JSON.stringify(collection.pins.map(pin => ids.get(pin)))]);
    created.push({ id, title: collection.title });
  }
  return { books: [...books.values()].map(book => book.id), collections: created };
}
