import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { insertDocument, documentVersions, type DocumentVersions } from '../../knowledge/src/documents.ts';
import type { Edition } from '../../knowledge/src/publishing-editions.ts';
import { invalidTransfer } from '../../knowledge/src/xml/transfer-format.ts';
import { standaloneWorkspaceId as workspace } from '../../workspace/src/working-groups.ts';

import { markdownValid, titleValid, type EditionImport } from '../../knowledge/src/xml/edition-import.ts';

export { readEditionImport, type EditionImport } from '../../knowledge/src/xml/edition-import.ts';
export { editionRecords } from '../../knowledge/src/xml/edition-records.ts';

export function markdownImport(title: string, markdown: string): Edition[] {
  if (!titleValid(title) || !markdownValid(markdown)) throw invalidTransfer('Enter a title and choose a non-empty Markdown file up to two million characters.');
  return [{ id: randomUUID(), book_id: randomUUID(), number: 1, title: title.trim(), markdown, related: null }];
}

export type ImportProvenance = { marketplaceOrigin: string; listingId: string; releaseId: string; checksum: string; citation: string };

export async function importEditions(db: PoolClient, actor: Actor, group: string, { editions, collections }: EditionImport, versions: DocumentVersions = documentVersions, provenance?: ImportProvenance) {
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
    await versions.insertEdition(db, { id, documentId: book.id, base: book.parent, authorId: actor.id, now: new Date(),
      content: { title: edition.title, bodyMarkdown: edition.markdown, related: edition.related ? ids.get(edition.related) : null,
        ...(provenance ? { marketplaceSource: { ...provenance, sourceEditionId: edition.id } } : {}) } });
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
  return { books: [...books.values()].map(book => book.id), collections: created,
    editions: [...ids].map(([sourceEditionId, localEditionId]) => ({ sourceEditionId, localEditionId })) };
}
