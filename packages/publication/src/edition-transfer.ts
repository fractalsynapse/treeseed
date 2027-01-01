import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { insertDocument, documentVersions, type DocumentVersions } from '../../knowledge/src/documents.ts';
import type { Edition } from '../../knowledge/src/publishing-editions.ts';
import { outlineFromEdition } from '../../knowledge/src/book-outline.ts';
import { invalidTransfer } from '../../knowledge/src/xml/transfer-format.ts';
import { standaloneWorkspaceId as workspace } from '../../workspace/src/working-groups.ts';

import { importPinnedEvidence, portableEvidence } from './publishing-evidence-archive.ts';
import type { KnowledgeFile } from '../../knowledge/src/xml/read.ts';
import { readEditionImport as coreRead, markdownValid, titleValid, type EditionImport as CoreEditionImport } from '../../knowledge/src/xml/edition-import.ts';

export type EditionImport = CoreEditionImport & { evidence?: ReturnType<typeof portableEvidence>['evidence'] };
export function readEditionImport(file: KnowledgeFile): EditionImport {
  const { editionsFile, evidence } = portableEvidence(file);
  return { ...coreRead(editionsFile), evidence };
}
export { editionRecords } from '../../knowledge/src/xml/edition-records.ts';

export function markdownImport(title: string, markdown: string): Edition[] {
  if (!titleValid(title) || !markdownValid(markdown)) throw invalidTransfer('Enter a title and choose a non-empty Markdown file up to two million characters.');
  return [{ id: randomUUID(), book_id: randomUUID(), number: 1, title: title.trim(), markdown, related: null }];
}

export type ImportProvenance = { marketplaceOrigin: string; listingId: string; releaseId: string; checksum: string; citation: string };

export async function importEditions(db: PoolClient, actor: Actor, group: string, { editions, collections, evidence }: EditionImport, versions: DocumentVersions = documentVersions, provenance?: ImportProvenance, evidenceService?: import('cordis').Context['publishingEvidence']) {
  const ids = new Map(editions.map(edition => [edition.id, randomUUID()]));
  const books = new Map(editions.map(edition => [edition.book_id, randomUUID()]));
  const parents = new Map<string, string>();
  const imported = await importPinnedEvidence(db, group, editions, evidence ?? [], ids, books);
  for (const edition of imported.sort((left, right) => left.number - right.number)) {
    const book = books.get(edition.book_id)!;
    const parent = parents.get(book);
    if (!parent) {
      await insertDocument(db, { id: book, workspaceId: workspace, kind: 'book', title: edition.title, teamId: group, visibility: 'team' });
    }
    const id = ids.get(edition.id)!;
    await versions.insertEdition(db, { id, documentId: book, base: parent ?? null, authorId: actor.id, now: new Date(),
      content: { title: edition.title, bodyMarkdown: edition.markdown, related: edition.related ? ids.get(edition.related) : null,
        ...(provenance ? { marketplaceSource: { ...provenance, sourceEditionId: edition.id } } : {}) } });
    if (evidenceService && edition.markdown.includes('<!-- treeseed:section ')) {
      await evidenceService.recordUses(db,group,outlineFromEdition(edition.title,edition.markdown),book,id);
    }
    parents.set(book, id);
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
  return { books: [...books.values()], collections: created,
    editions: [...ids].map(([sourceEditionId, localEditionId]) => ({ sourceEditionId, localEditionId })) };
}
