import { createHash } from 'node:crypto';
import { knowledgeXml, xmlKey, type XmlLink, type XmlProfile, type XmlRecord } from './format.ts';
import { KnowledgeFileError, knowledgeFileLimits, type Part } from './read.ts';
import type { Json } from '../../../runtime/src/digest.ts';

export const publishingXmlFormat = { namespace: 'urn:treeseed:publishing:1', version: 1 };

export function transferRecord(kind: string, id: string, data: Json, display: { title?: string; markdown?: string; links?: XmlLink[] } = {}): XmlRecord {
  return { key: xmlKey(kind, id), kind, id, fields: [{ name: 'data', value: data }], ...display };
}

export function transferXml(profile: XmlProfile, id: string, asOf: string, source: string, records: XmlRecord[], documentLimit = knowledgeFileLimits.document) {
  const xml = [...knowledgeXml(publishingXmlFormat, { id, profile, asOf }, source, records)].join('');
  const bytes = Buffer.byteLength(xml);
  if (bytes > (profile === 'historical_knowledge' ? knowledgeFileLimits.archive : documentLimit)) {
    throw new KnowledgeFileError(413, 'The export exceeds the file size limit for this format.');
  }
  return { xml, bytes, sha256: createHash('sha256').update(xml).digest('hex') };
}

export function invalidTransfer(message = 'The publishing XML contains invalid or incomplete records.') {
  return new KnowledgeFileError(422, message);
}

export function transferData(part: Part): Record<string, unknown> {
  const field = part.children.find(child => child.name === 'field' && child.props.name === 'data');
  if (field?.props.encoding !== 'json' || part.props.key !== xmlKey(part.props.kind!, part.props.id!)) throw invalidTransfer();
  let value: unknown;
  try { value = JSON.parse(field.text); } catch { throw invalidTransfer(); }
  if (!value || typeof value !== 'object' || Array.isArray(value) || (value as { id?: string }).id !== part.props.id) throw invalidTransfer();
  return value as Record<string, unknown>;
}

export function transferText(value: unknown) {
  if (typeof value !== 'string') throw invalidTransfer();
  return value;
}
