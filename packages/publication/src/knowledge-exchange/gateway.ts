import { createHash } from 'node:crypto';
import { PublishingError } from '../../../runtime/src/record-input.ts';
import { knowledgeFileLimits } from '../../../knowledge/src/xml/read.ts';

export type ExchangeEdition = { editionId: string; bookId: string; number: number; title: string; citation: string };
export type ExchangeDescriptor = {
  sourceInstallationId: string;
  sourceCollectionId: string;
  sourceReleaseId: string;
  citation: string;
  format: 'treeseed-collection-xml/1';
  sha256: string;
  bytes: number;
  reuseTerms: string;
  editions: ExchangeEdition[];
};
export type ExchangeOffer = { title: string; summary: string; descriptor: ExchangeDescriptor };
export type ExchangePin = { listingId: string; releaseId: string };
export type ExchangeRelease = { id: string; listingId: string; publishedAt: string; descriptor: ExchangeDescriptor };
export type ExchangeReceipt = ExchangePin & {
  id: string;
  status: 'awaiting_artifact' | 'verifying' | 'published' | 'failed' | 'withdrawn';
};

const invalid = () => new PublishingError(503, 'The Knowledge marketplace returned an invalid or incomplete result.');
const safeId = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,159}$/;
function id(value: unknown): string {
  if (typeof value !== 'string' || !safeId.test(value)) throw invalid();
  return value;
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
}
function text(value: unknown, length: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > length) throw invalid();
  return value;
}
function citation(value: unknown) {
  const source = text(value, 2048);
  const url = new URL(source);
  if (url.protocol !== 'https:' || url.username || url.password) throw invalid();
  return source;
}
export const exchangeChecksum = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function descriptor(input: unknown): ExchangeDescriptor {
  const row = record(input);
  const { format, sha256, bytes } = row;
  if (format !== 'treeseed-collection-xml/1' || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256) ||
      typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 1 || bytes > knowledgeFileLimits.document ||
      !Array.isArray(row.editions) || !row.editions.length || row.editions.length > 100) throw invalid();
  const editions = row.editions.map(value => {
    const edition = record(value);
    if (typeof edition.number !== 'number' || !Number.isSafeInteger(edition.number) || edition.number < 1) throw invalid();
    return { editionId: id(edition.editionId), bookId: id(edition.bookId), number: edition.number,
      title: text(edition.title, 160), citation: citation(edition.citation) };
  });
  if (new Set(editions.map(edition => edition.editionId)).size !== editions.length) throw invalid();
  return {
    format, sha256, bytes, editions, citation: citation(row.citation), reuseTerms: text(row.reuseTerms, 2000),
    sourceInstallationId: id(row.sourceInstallationId), sourceCollectionId: id(row.sourceCollectionId), sourceReleaseId: id(row.sourceReleaseId),
  };
}

export function platfolioKnowledgeGateway(config: { origin: string; teamId?: string; credential?: string; stagingKey?: string; fetch?: typeof fetch }) {
  const base = new URL(config.origin);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (base.href !== base.origin + '/' || !(base.protocol === 'https:' || base.protocol === 'http:' && loopback)) {
    throw new Error('Configure the HTTPS origin of the Platfolio Knowledge hub.');
  }
  if (Boolean(config.teamId) !== Boolean(config.credential)) throw new Error('Pair the Platfolio team and Knowledge publisher credential together.');
  const team = config.teamId && '/teams/' + id(config.teamId);
  const catalog = config.stagingKey ? '/api/v2/staging/marketplace/catalogs/treeseed' : '/api/v2/marketplace/catalogs/treeseed';
  const request = config.fetch ?? fetch;
  async function call(path: string, init?: RequestInit) {
    let response: Response;
    try {
      const headers = new Headers(init?.headers);
      if (config.stagingKey) headers.set('X-Platfolio-Staging-Catalog-Key', config.stagingKey);
      response = await request(new URL(catalog + path, base), { ...init, headers, redirect: 'error', signal: AbortSignal.timeout(25_000) });
    } catch { throw new PublishingError(503, 'The Knowledge marketplace is unavailable.'); }
    if (response.ok) return response;
    await response.body?.cancel().catch(() => {});
    if (response.status === 404) throw new PublishingError(404, 'Knowledge release or publication unavailable.');
    if (response.status === 409 || response.status === 422) throw new PublishingError(409, 'Platfolio rejected this exact Knowledge publication.');
    if (response.status === 401 || response.status === 403) throw new PublishingError(403, 'The paired Knowledge publisher grant is required.');
    throw new PublishingError(503, 'The Knowledge marketplace could not complete the request.');
  }
  function publicPath(pin: ExchangePin) { return '/knowledge/' + id(pin.listingId) + '/releases/' + id(pin.releaseId); }
  function publisher(path: string, method: string, key?: string, body?: Uint8Array, media?: string) {
    if (!team || !config.credential) throw new PublishingError(403, 'Pair this hub to a Knowledge publisher team first.');
    return call(team + path, { method, headers: {
      Authorization: 'Bearer ' + config.credential,
      ...(key ? { 'Idempotency-Key': key } : {}),
      ...(media ? { 'Content-Type': media } : {}),
    }, ...(body ? { body: Uint8Array.from(body) } : {}) });
  }

  async function json(response: Response, cap = 1_048_576) {
    return JSON.parse(Buffer.from(await readBounded(response, cap)).toString('utf8')) as unknown;
  }
  async function receipt(response: Response): Promise<ExchangeReceipt> {
    const result = record(await json(response));
    switch (result.status) {
      case 'awaiting_artifact': case 'verifying': case 'published': case 'failed': case 'withdrawn':
        return { id: id(result.id), listingId: id(result.listingId), releaseId: id(result.releaseId), status: result.status };
      default: throw invalid();
    }
  }
  return {
    async begin(offer: ExchangeOffer, key: string) {
      return receipt(await publisher('/knowledge-publications', 'POST', key, Buffer.from(JSON.stringify(offer)), 'application/json'));
    },
    async status(publicationId: string) {
      return receipt(await publisher('/knowledge-publications/' + id(publicationId), 'GET'));
    },
    async upload(publicationId: string, xml: Uint8Array, key: string) {
      return receipt(await publisher('/knowledge-publications/' + id(publicationId) + '/artifact', 'PUT', key, xml, 'application/xml'));
    },
    async withdraw(pin: ExchangePin, key: string) {
      await publisher('/knowledge-releases/' + id(pin.releaseId) + '/withdrawal', 'PUT', key);
    },
    async release(pin: ExchangePin): Promise<ExchangeRelease> {
      const row = record(await json(await call(publicPath(pin))));
      if (row.id !== pin.releaseId || row.listingId !== pin.listingId || typeof row.publishedAt !== 'string' ||
        !Number.isFinite(Date.parse(row.publishedAt))) throw invalid();
      return { id: pin.releaseId, listingId: pin.listingId, publishedAt: row.publishedAt, descriptor: descriptor(row.descriptor) };
    },
    async download(release: ExchangeRelease) {
      const response = await call(publicPath({ releaseId: release.id, listingId: release.listingId }) + '/artifact');
      if (response.headers.get('content-type')?.split(';')[0] !== 'application/xml') throw invalid();
      const xml = await readBounded(response, release.descriptor.bytes);
      if (xml.byteLength !== release.descriptor.bytes || exchangeChecksum(xml) !== release.descriptor.sha256) throw invalid();
      return xml;
    },
    async search(query: string, pin?: ExchangePin, cursor?: string) {
      const params = new URLSearchParams({ q: query });
      if (pin) params.set('releaseId', id(pin.releaseId));
      if (cursor) params.set('cursor', cursor);
      const result = record(await json(await call('/knowledge/search?' + params)));
      if (!Array.isArray(result.items) || result.items.length > 100 ||
          result.nextCursor !== undefined && (typeof result.nextCursor !== 'string' || result.nextCursor.length > 2048)) throw invalid();
      const items = result.items.map(value => {
        const hit = record(value);
        const listingId = id(hit.listingId);
        const releaseId = id(hit.releaseId);
        if (pin && (pin.listingId !== listingId || pin.releaseId !== releaseId)) throw invalid();
        const edition = record(hit.edition);
        return { listingId, releaseId, editionId: id(edition.editionId), title: text(edition.title, 160),
          citation: citation(edition.citation), snippet: typeof hit.snippet === 'string' ? hit.snippet : '' };
      });
      return { items, ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}) };
    },
  };
}

async function readBounded(response: Response, maximum: number) {
  const reader = response.body?.getReader();
  if (!reader) throw invalid();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) return Buffer.concat(chunks, size);
      size += item.value.byteLength;
      if (size > maximum) {
        await reader.cancel().catch(() => {});
        throw invalid();
      }
      chunks.push(item.value);
    }
  } finally { reader.releaseLock(); }
}
export type KnowledgeGateway = ReturnType<typeof platfolioKnowledgeGateway>;
