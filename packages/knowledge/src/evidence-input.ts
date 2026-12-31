import { PublishingError, recordId } from '../../runtime/src/record-input.ts';
import type { EvidencePlacement } from './evidence-links.ts';

export type EvidenceFields = Record<string, unknown>;
export type EvidenceType = 'source' | 'passage' | 'file' | 'folder';
export type EvidenceData = {
  title: string; attribution?: string; sourceKind?: 'website' | 'upload' | 'book'; original?: string;
  file?: string; edition?: string; filename?: string; mime?: string; share?: boolean; description?: string; size?: number;
  location?: string; link?: string; excerpt?: string; publicExcerpt?: boolean;
};

export const maxEvidenceFile = 16 * 1024 * 1024;
export const invalidEvidence = (message = 'Check the details and try again.') => new PublishingError(400, message);
export const unavailableEvidence = () => new PublishingError(404, 'This item is unavailable.');
export const changedEvidence = () => new PublishingError(409, 'This item changed. Reopen it before saving.');

export function evidenceText(value: unknown, length: number, required = false, multiline = false) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string' || value.includes('\0') || (!multiline && /[\r\n]/.test(value))) throw invalidEvidence();
  const text = value.trim();
  if ((required && !text) || text.length > length) throw invalidEvidence('Check the required fields and their length.');
  return text;
}

export function evidenceUrl(value: unknown, required = false) {
  const input = evidenceText(value, 2000, required);
  if (!input) return undefined;
  try {
    const url = new URL(input);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return url.href;
  } catch { /* A full website address is required. */ }
  throw invalidEvidence('Enter a full website address starting with https:// or http://.');
}

const starts = (bytes: Buffer, hex: string) => bytes.subarray(0, hex.length / 2).equals(Buffer.from(hex, 'hex'));
export function readMedia(input: EvidenceFields, bytes: Buffer) {
  const mime = evidenceText(input.mime, 100).toLowerCase() || 'application/octet-stream';
  if (!bytes.length || bytes.length > maxEvidenceFile) throw invalidEvidence('Choose a file up to 16 MiB.');
  const signatures: Record<string, () => boolean> = {
    'image/png': () => starts(bytes, '89504e470d0a1a0a'),
    'image/jpeg': () => starts(bytes, 'ffd8ff'),
    'image/gif': () => /^GIF8[79]a/.test(bytes.toString('ascii', 0, 6)),
    'image/webp': () => bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
    'application/pdf': () => bytes.toString('ascii', 0, 5) === '%PDF-',
    'video/mp4': () => bytes.toString('ascii', 4, 8) === 'ftyp',
    'video/webm': () => starts(bytes, '1a45dfa3'),
    'text/plain': () => !bytes.includes(0),
  };
  if (!Object.hasOwn(signatures, mime) || !signatures[mime]!()) {
    throw invalidEvidence('Choose a PNG, JPEG, GIF, WebP, PDF, plain text, MP4, or WebM file.');
  }
  const filename = evidenceText(input.filename, 160, true).replace(/[/\\]/g, '_');
  return { title: evidenceText(input.title, 160) || filename, mime, filename, size: bytes.length,
    description: evidenceText(input.description, 400, mime.startsWith('image/')), share: input.share === true };
}

export function normalizePlacement(value: unknown, id: string): EvidencePlacement {
  if (!value || typeof value !== 'object') throw invalidEvidence();
  const input = value as EvidenceFields;
  return { id: recordId(id), revision: recordId(input.revision), label: evidenceText(input.label, 160, true),
    ...(typeof input.sourceRevision === 'string' && input.sourceRevision && { sourceRevision: recordId(input.sourceRevision) }),
    alt: evidenceText(input.alt, 400) || undefined, caption: evidenceText(input.caption, 400) || undefined };
}
