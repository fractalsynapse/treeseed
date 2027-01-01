import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Edition } from '../../knowledge/src/edition.ts';
import type { EvidenceData, EvidenceType } from '../../knowledge/src/evidence-input.ts';
import { evidenceUrl, readMedia } from '../../knowledge/src/evidence-input.ts';
import { evidencePlacements, readEvidenceLink, rewriteEvidenceDestinations } from '../../knowledge/src/evidence-links.ts';
import { verifyArchiveBlob } from '../../knowledge/src/xml/archive-files.ts';
import type { KnowledgeFile } from '../../knowledge/src/xml/read.ts';
import { invalidTransfer, transferData, transferRecord } from '../../knowledge/src/xml/transfer-format.ts';
import { workspaceEditionPath } from '../../knowledge/src/publishing-references.ts';
import type { Json } from '../../runtime/src/digest.ts';
import { recordId } from '../../runtime/src/record-input.ts';

export const hashBytes = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
type Query = Pick<PoolClient, 'query'>;
export type EvidenceRevision = { id: string; record_id: string; data: EvidenceData; bytes: Buffer | null };
type PortableEvidence = { id: string; record: string; kind: EvidenceType; parent: string | null; data: EvidenceData;
  file?: { sha256: string; base64: string } };

export function checkedFile(data: EvidenceData, bytes: Buffer) {
  try {
    const validated = readMedia(data, bytes);
    if (validated.filename !== data.filename || validated.size !== data.size || validated.mime !== data.mime) throw invalidTransfer();
  } catch {
    throw invalidTransfer('A saved file has invalid media details or bytes.');
  }
}

export function validateEvidenceLocations(data: EvidenceData) {
  if (!data || typeof data.title !== 'string' || !data.title.trim() || data.title.length > 160) {
    throw invalidTransfer('An archived evidence record has an invalid title.');
  }
  if (data.link) evidenceUrl(data.link, true);
  if (data.sourceKind === 'website') evidenceUrl(data.original, true);
  if (data.sourceKind === 'upload') recordId(data.file);
  if (data.sourceKind === 'book') {
    if (data.edition) recordId(data.edition);
    if (data.original && !/^\/work\/books\/[0-9a-f-]{36}\?edition=[0-9a-f-]{36}$/.test(data.original)) throw invalidTransfer();
  }
}

export async function pinnedEvidenceRecords(db: Query, group: string, editions: Edition[]) {
  const placements = editions.flatMap(item => evidencePlacements(item.markdown));
  const requested = new Set(placements.flatMap(item => [item.revision, ...(item.sourceRevision ? [item.sourceRevision] : [])]));
  if (!requested.size) return [];
  const { rows } = await db.query<EvidenceRevision & { kind: EvidenceType; parent_id: string | null }>(`
    SELECT v.id,v.record_id,v.data,v.bytes,r.kind,r.parent_id FROM publishing_evidence_revisions v
    JOIN publishing_evidence_records r ON r.id=v.record_id WHERE r.group_id=$1 AND
      (v.id=ANY($2::uuid[]) OR v.id::text IN (SELECT entry.data->>'file' FROM publishing_evidence_revisions entry WHERE entry.id=ANY($2::uuid[])))
    ORDER BY v.id`, [group, [...requested]]);
  const found = new Set(rows.map(row => row.id));
  if ([...requested].some(id => !found.has(id)) || rows.some(row => row.data.file && !found.has(row.data.file))) {
    throw invalidTransfer('A pinned source or file is missing.');
  }
  return rows.map(row => {
    if (row.bytes) checkedFile(row.data, row.bytes);
    const file = row.bytes ? { sha256: hashBytes(row.bytes), base64: row.bytes.toString('base64') } : undefined;
    const value: PortableEvidence = { id: row.id, record: row.record_id, kind: row.kind, parent: row.parent_id, data: row.data,
      ...(file && { file }) };
    return transferRecord('pinned_evidence', row.id, value as Json);
  });
}

export function portableEvidence(file: KnowledgeFile) {
  const evidence = file.records.filter(record => record.props.kind === 'pinned_evidence').map(part => {
    const row = transferData(part) as PortableEvidence;
    recordId(row.id);
    recordId(row.record);
    if (row.parent) recordId(row.parent);
    if (!['file', 'source', 'passage'].includes(row.kind) || typeof row.data?.title !== 'string' || !row.data.title.trim() ||
        row.data.title.length > 160 || (row.kind === 'file') !== Boolean(row.file) || (row.kind === 'passage') !== Boolean(row.parent)) {
      throw invalidTransfer('A pinned evidence record is incomplete.');
    }
    validateEvidenceLocations(row.data);
    if (row.file) checkedFile(row.data, verifyArchiveBlob(row.file.base64, row.file.sha256, invalidTransfer));
    return row;
  });
  return { editionsFile: { ...file, records: file.records.filter(record => record.props.kind !== 'pinned_evidence') }, evidence };
}

export async function importPinnedEvidence(db: Query, group: string, editions: Edition[], evidence: PortableEvidence[],
  editionIds: Map<string, string>, bookIds: Map<string, string>) {
  if (!evidence.length) {
    // Earlier XML could contain managed links without the bytes needed to recreate them.
    return editions;
  }
  const records = new Map<string, PortableEvidence>();
  const ids = new Map(evidence.map(item => [item.id, randomUUID()]));
  for (const row of evidence) {
    const current = records.get(row.record);
    if (current && (current.kind !== row.kind || current.parent !== row.parent)) throw invalidTransfer();
    records.set(row.record, row);
  }
  const revisions = new Map(evidence.map(item => [item.id, item]));
  const recordIds = new Map([...records.keys()].map(id => [id, randomUUID()]));
  if (ids.size !== evidence.length) throw invalidTransfer();
  for (const edition of editions) {
    for (const pin of evidencePlacements(edition.markdown)) {
      const item = revisions.get(pin.revision);
      const source = pin.sourceRevision && revisions.get(pin.sourceRevision);
      if (!item || (pin.sourceRevision ? !source || item.kind !== 'passage' || source.kind !== 'source' || item.parent !== source.record :
        item.kind !== 'file')) throw invalidTransfer('An edition has an unavailable pinned source or file.');
    }
  }
  for (const [record, row] of records) {
    await db.query('INSERT INTO publishing_evidence_records (id,group_id,kind) VALUES ($1,$2,$3)', [recordIds.get(record), group, row.kind]);
  }
  for (const row of evidence) {
    const data = { ...row.data };
    if (data.file) {
      const associated = revisions.get(data.file);
      if (associated?.kind !== 'file') throw invalidTransfer('A source upload is missing.');
      data.file = ids.get(data.file);
    }
    if (data.sourceKind === 'book') {
      const original = editions.find(edition => edition.id === data.edition);
      data.edition = original ? editionIds.get(original.id) : undefined;
      data.original = original ? workspaceEditionPath(bookIds.get(original.book_id)!, data.edition!) : undefined;
    }
    const bytes = row.file && verifyArchiveBlob(row.file.base64, row.file.sha256, invalidTransfer);
    await db.query('INSERT INTO publishing_evidence_revisions (id,record_id,data,bytes) VALUES ($1,$2,$3,$4)',
      [ids.get(row.id), recordIds.get(row.record), data, bytes ?? null]);
  }
  for (const [record, row] of records) {
    if (row.parent && records.get(row.parent)?.kind !== 'source') throw invalidTransfer('A passage has no source.');
    await db.query('UPDATE publishing_evidence_records SET current_revision=$2,parent_id=$3 WHERE id=$1',
      [recordIds.get(record), ids.get(row.id), row.parent ? recordIds.get(row.parent) : null]);
  }
  return editions.map(edition => ({ ...edition, markdown: rewriteEvidenceDestinations(edition.markdown, url => {
    const link = readEvidenceLink(url)!;
    const revision = ids.get(link.revision);
    if (!revision) return url;
    return url.replace(link.revision, revision).replace(/([?&]source=)([0-9a-f-]{36})/, (original, field, id) =>
      ids.has(id) ? field + ids.get(id) : original);
  }) }));
}
