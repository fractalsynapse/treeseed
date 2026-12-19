import type { ArchiveRelation, ArchiveStorageRow as ArchiveRow } from '../archive.ts';
import { digestJson } from '../../../runtime/src/digest.ts';
import { xmlHeader, xmlKey, xmlRecords, type XmlField, type XmlFormat, type XmlRecord } from './format.ts';
import type { KnowledgeFile, Part } from './read.ts';
import { decodeArchiveBlob, verifyArchiveBlob, validBlobRef, type BackupRecipe, type BlobRef, type HistoricalFiles } from './archive-files.ts';

export type ArchiveRows = Map<string, ArchiveRow[]>;
export type ArchiveEdge = { source: string; target: string; from: string[]; to: string[]; required: boolean };
export const archiveRelationName = (edge: ArchiveEdge) => edge.from.join('_and_') + '_to_' + edge.target;
export const archiveIdentifierPattern = /^[A-Za-z0-9_-]{1,128}$/;
export const archiveDigestPattern = /^[a-f0-9]{64}$/;

export function archiveRecordId(table: ArchiveRelation, row: ArchiveRow) {
  const parts = table.keys.map(column => row[column]);
  if (parts.some(value => value === null || value === undefined)) throw new Error('An archive record has no identity.');
  return parts.length === 1 ? parts[0]! : JSON.stringify(parts);
}

export function validateArchiveGraph(tables: ArchiveRows, edges: readonly ArchiveEdge[]) {
  for (const edge of edges) {
    const targets = new Set((tables.get(edge.target) ?? []).map(row => JSON.stringify(edge.to.map(column => row[column]))));
    for (const row of tables.get(edge.source) ?? []) {
      const key = edge.from.map(column => row[column]);
      if (key.every(value => value !== null) && edge.required && !targets.has(JSON.stringify(key))) {
        throw new Error(`An archive record has an unavailable relation: ${archiveRelationName(edge)}.`);
      }
    }
  }
}

function fieldValue(field: Part, invalidArchive: (message?: string) => Error) {
  if (field.props.encoding === 'text') return field.text;
  if (field.props.encoding === 'json' && field.text === 'null') return null;
  if (field.props.encoding === 'utf8-base64') {
    const bytes = decodeArchiveBlob(field.text, invalidArchive);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }
  throw invalidArchive();
}

export function readHistoricalRecords<Header>(file: Pick<KnowledgeFile, 'records'>, policy: {
  tables: ReadonlyMap<string, ArchiveRelation>;
  edges: readonly ArchiveEdge[];
  invalid(message?: string): Error;
  validateHeader(fields: XmlField[], tables: ArchiveRows): Header;
  additionalLinks(kind: string, row: ArchiveRow, has: (key: string) => boolean): NonNullable<XmlRecord['links']>;
}) {
  const { invalid: invalidArchive } = policy;
  const keyFor = (kind: string, row: ArchiveRow) => xmlKey(kind, archiveRecordId(policy.tables.get(kind)!, row));
  const tables: ArchiveRows = new Map();
  const archive = file.records[0];
  const counts = new Map<string, number>();
  const xml: XmlRecord[] = file.records.map(part => {
    const { kind, id, key, digest } = part.props;
    const fields: XmlField[] = [];
    const links: NonNullable<XmlRecord['links']> = [];
    let title: string | undefined;
    let markdown: string | undefined;
    for (const child of part.children) {
      if (child.name === 'field') fields.push({ name: child.props.name, value: fieldValue(child, invalidArchive) });
      else if (child.name === 'link' && child.props.ordinal === undefined) links.push({ relation: child.props.relation, target: child.props.target });
      else if (child.name === 'title') title = child.text;
      else if (child.name === 'markdown') markdown = child.text;
      else throw invalidArchive();
    }
    if (part.props.ordinal !== undefined) throw invalidArchive();
    if (part !== archive) {
      const table = policy.tables.get(kind);
      const row = Object.fromEntries(fields.map(field => [field.name, field.value])) as ArchiveRow;
      if (!table || table.columns.length !== fields.length ||
        !table.columns.every((column, i) => fields[i]?.name === column) || digest !== digestJson(row)
        || table.keys.some(column => row[column] === null) || id !== archiveRecordId(table, row) || key !== keyFor(kind, row)) throw invalidArchive();
      const entries = tables.get(kind) ?? [];
      entries.push(row);
      tables.set(kind, entries);
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
      if (links.length) counts.set('relationship', (counts.get('relationship') ?? 0) + links.length);
    }
    return { key, kind, id, digest, fields, links, title, markdown };
  });

  if (!archive || archive.props.kind !== 'backup' || !archiveIdentifierPattern.test(archive.props.id)
    || archive.props.key !== xmlKey('backup', archive.props.id)) throw invalidArchive();
  const header = policy.validateHeader(xml[0].fields!, tables);
  try { validateArchiveGraph(tables, policy.edges); }
  catch (error) { throw invalidArchive(error instanceof Error ? error.message : undefined); }
  const byKey = new Map<string, ArchiveRow>();
  for (const [table, rows] of tables) for (const row of rows) byKey.set(keyFor(table, row), row);
  const index = policy.edges.map(edge => ({ edge, ids: new Map((tables.get(edge.target) ?? []).map(row =>
    [JSON.stringify(edge.to.map(column => row[column])), keyFor(edge.target, row)])) }));
  for (const record of xml.slice(1)) {
    const row = byKey.get(record.key)!;
    const expected = index.filter(({ edge }) => edge.source === record.kind).flatMap(({ edge, ids }) => {
      const target = ids.get(JSON.stringify(edge.from.map(column => row[column])));
      return target ? [{ relation: archiveRelationName(edge), target }] : [];
    });
    expected.push(...policy.additionalLinks(record.kind, row, key => byKey.has(key)));
    if (JSON.stringify(expected) !== JSON.stringify(record.links)) throw invalidArchive();
  }
  return { xml, tables, header, backupId: archive.props.id,
    counts: [...counts].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([kind, count]) => ({ kind, count })) };
}

export function archivedRecipe(row: ArchiveRow, invalidArchive: (message?: string) => Error): BackupRecipe {
  const blobs: unknown = JSON.parse(row.blobs ?? 'null');
  if (!row.prefix_digest || !archiveDigestPattern.test(row.prefix_digest) || !Array.isArray(blobs) || !blobs.every(validBlobRef)
    || new Set(blobs.map(ref => ref.sha256)).size !== blobs.length) throw invalidArchive();
  return { prefixDigest: row.prefix_digest, blobs };
}

export async function retainHistoricalArchive(file: Pick<KnowledgeFile, 'blobs' | 'snapshotId' | 'asOf' | 'source' | 'sha256'>, format: XmlFormat,
  xml: XmlRecord[], files: HistoricalFiles, artifacts: { recipes: ArchiveRow[]; snapshots: ArchiveRow[]; markdown: ArchiveRow[] },
  invalidArchive: (message?: string) => Error,
) {
  const blobs: BlobRef[] = file.blobs.map(part => {
    const ref = { sha256: part.props.sha256, mediaType: part.props.mediaType };
    if (Object.keys(part.props).length !== 2 || !validBlobRef(ref)) throw invalidArchive();
    return ref;
  });
  const byDigest = new Set(blobs.map(blob => blob.sha256));
  if (byDigest.size !== blobs.length) throw invalidArchive();
  const recipes = new Map((artifacts.recipes).map(row => [row.snapshot_id, archivedRecipe(row, invalidArchive)]));
  const known = new Set<string>();
  function requireBlob(sha: string | null) {
    if (!sha || !byDigest.has(sha)) throw invalidArchive('A retained export artifact is missing.');
    known.add(sha);
  }
  for (const row of artifacts.markdown) requireBlob(JSON.parse(row.receipt!).sha256);
  for (const row of artifacts.snapshots) {
    if (!row.sha256 || !archiveDigestPattern.test(row.sha256)) throw invalidArchive();
    const recipe = recipes.get(row.id);
    if (!recipe) { requireBlob(row.sha256); continue; }
    requireBlob(recipe.prefixDigest);
    for (const ref of recipe.blobs) requireBlob(ref.sha256);
  }
  if (known.size !== blobs.length) throw invalidArchive('The archive contains an unreferenced artifact.');
  for (const [index, ref] of blobs.entries()) {
    const bytes = verifyArchiveBlob(file.blobs[index].text, ref.sha256, invalidArchive);
    await files.storeContent([bytes]);
  }
  function* prefix() {
    yield* xmlHeader(format, { id: file.snapshotId, profile: 'historical_knowledge', asOf: file.asOf }, file.source);
    yield* xmlRecords(xml);
  }
  const recipe = { prefixDigest: await files.storeContent(prefix()), blobs };
  if (!await files.verify(recipe, file.sha256)) throw invalidArchive('The Historical knowledge file is not in the saved canonical format.');
  for (const row of artifacts.snapshots) {
    const prior = recipes.get(row.id);
    if (prior && !await files.verify(prior, row.sha256!)) throw invalidArchive('An earlier backup does not match its recorded checksum.');
  }
  return recipe;
}
