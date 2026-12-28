import type { PoolClient, QueryResultRow } from 'pg';
import { documentVersions, type DocumentVersions } from './documents.ts';
import type { EditionContent } from './edition-content.ts';

export function openDocumentVersions(content: EditionContent): DocumentVersions {
  const sql = documentVersions;

  async function insertEdition<Row extends QueryResultRow>(db: Pick<PoolClient, 'query'>, input: Parameters<DocumentVersions['insertEdition']>[1]) {
    const { pointer, metadata } = await content.stage(db, input.documentId, input.id, input.content);
    const saved = await sql.insertEdition<Row>(db, { ...input, content: metadata });
    await content.record(db, input.id, pointer);
    return content.materialize({ ...saved, content: input.content });
  }

  const versions: DocumentVersions = {
    ...sql,
    insertEdition,
    openedEdition: content.materialize,
    saveDocumentVersion: (db, input) => sql.saveDocumentVersion(db, input, insertEdition),
    retainArchivedEdition: content.retainArchived,
    importEdition: (db, input) => sql.importEdition(db, input, async (query, document, edition, bytes) => {
      const { pointer, metadata } = await content.stage(query, document, edition, bytes);
      return { metadata, persist: tx => content.record(tx, edition, pointer) };
    }),
    async readEditionRows<Book, Stored>(db: Parameters<typeof sql.readEditionRows>[0], scope: Parameters<typeof sql.readEditionRows>[1],
      cutoff: Parameters<typeof sql.readEditionRows>[2]) {
      const rows = await sql.readEditionRows<Book, Stored>(db, scope, cutoff);
      return Promise.all(rows.map(async row => ({ ...row, edition: row.edition && await content.materialize(row.edition as QueryResultRow) as Stored | null })));
    },
    readDocumentSnapshot(db, scope, at, cutoff, policy, readRows = sql.readEditionRows) {
      // Leave the raw SQL rows closed until the derivative book and edition policies admit them.
      return sql.readDocumentSnapshot(db, scope, at, cutoff, policy,
        readRows === versions.readEditionRows ? sql.readEditionRows : readRows, content.materialize);
    },
    async listStoredEditions<Row extends QueryResultRow>(...args: Parameters<typeof sql.listStoredEditions>) {
      return Promise.all((await sql.listStoredEditions<Row>(...args)).map(content.materialize));
    },
    async readStoredEdition<Row extends QueryResultRow>(...args: Parameters<typeof sql.readStoredEdition>) {
      const row = await sql.readStoredEdition<Row>(...args);
      return row && content.materialize(row);
    },
    async workspaceEditions<Content>(...args: Parameters<typeof sql.workspaceEditions>) {
      const rows = await sql.workspaceEditions<Content>(...args);
      return new Map(await Promise.all([...rows].map(async ([id, row]) => [id, await content.materialize(row)] as const)));
    },
    async scheduledDocumentEditions<Content>(...args: Parameters<typeof sql.scheduledDocumentEditions>) {
      return Promise.all((await sql.scheduledDocumentEditions<Content>(...args)).map(content.materialize));
    },
  };
  return versions;
}
