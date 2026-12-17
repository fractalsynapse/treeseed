import { digestJson, type Json } from '../../runtime/src/digest.ts';

/** Select a comparison base within the edition set already authorized by the product. */
export function editionComparison<Edition>(
  candidate: Edition | undefined,
  baseIdFor: (candidate: Edition) => string | null | undefined,
  readExact: (id: string) => Edition | undefined,
) {
  if (!candidate) return;
  const baseId = baseIdFor(candidate);
  const base = baseId ? readExact(baseId) : null;
  if (base !== undefined) return { candidate, base };
}

/** Bind review to the exact public projection, including order and any policy blockers. */
export function reviewDigest(projection: Json, prefix: '' | 'sha256:' = '') {
  return prefix + digestJson(projection);
}

export function markdownHeaders(download?: { filename: string; size?: number }) {
  const headers: Record<string, string> = { 'Content-Type': 'text/markdown; charset=utf-8' };
  if (download) {
    headers['Content-Disposition'] = `attachment; filename="${download.filename}"`;
    if (download.size !== undefined) headers['Content-Length'] = String(download.size);
  }
  return headers;
}
