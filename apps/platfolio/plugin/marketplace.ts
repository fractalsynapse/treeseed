import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import type { MarketplaceCatalogProvider } from '@platfolio/plugin-sdk/runtime-integration';
import type { KnowledgeCatalog, KnowledgeGrant, KnowledgeMarketplaceBinding, KnowledgeReceipt, KnowledgeStorage, StoredKnowledgeRelease } from './catalog.ts';
import { KnowledgeArtifactMismatch } from './r2.ts';

const maxXml = 8 * 1024 * 1024;
const headers = { 'Cache-Control': 'no-store' };
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const problem = (status: number, title: string) =>
  Response.json({ status, title }, { status, headers: { ...headers, 'Content-Type': 'application/problem+json' } });
const empty = () => new Response(null, { status: 204, headers });
const missing = () => problem(404, 'Knowledge release or publication unavailable');
const forbidden = () => problem(401, 'A current Knowledge publisher grant is required');
const json = (value: unknown, status = 200) => Response.json(value, { status, headers });
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._~-]{0,159}$/);
const requestKey = z.string().min(1).max(256);
const named = (max: number) => z.string().min(1).max(max).refine(value => value.trim().length > 0);
const citation = z.url({ protocol: /^https$/ }).max(2048).refine(value => {
  const url = new URL(value);
  return !url.username && !url.password;
});
const offer = z.strictObject({
  title: named(160), summary: z.string().max(2000),
  descriptor: z.strictObject({
    sourceInstallationId: id, sourceCollectionId: id, sourceReleaseId: id, citation, reuseTerms: named(2000),
    format: z.literal('treeseed-collection-xml/1'), sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.int().min(1).max(maxXml),
    editions: z.array(z.strictObject({ editionId: id, bookId: id, number: z.int().positive(), title: named(160), citation })).min(1).max(100)
      .refine(editions => new Set(editions.map(edition => edition.editionId)).size === editions.length),
  }),
});
const grantInput = z.strictObject({ sourceInstallationId: id, sourceOrigin: citation });

class InvalidInput extends Error {}

async function readBytes(request: Request, limit: number) {
  if (Number(request.headers.get('content-length')) > limit) throw new InvalidInput();
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let length = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) return Buffer.concat(chunks, length);
      length += next.value.byteLength;
      if (length > limit) {
        await reader.cancel().catch(() => undefined);
        throw new InvalidInput();
      }
      chunks.push(Buffer.from(next.value));
    }
  } finally {
    reader.releaseLock();
  }
}

async function readJson<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  try { return schema.parse(JSON.parse((await readBytes(request, 512 * 1024)).toString('utf8')) as unknown); }
  catch { throw new InvalidInput(); }
}

function required<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new InvalidInput();
  return result.data;
}

function window(query: Record<string, string>, scope: unknown) {
  const limit = query.limit === undefined ? 30 : required(z.string().regex(/^(?:[1-9][0-9]?|100)$/), query.limit);
  const fingerprint = digest(JSON.stringify(scope)).slice(0, 16);
  function cursor(value: string) { return Buffer.from(fingerprint + ':' + value).toString('base64url'); }
  let after: string | undefined;
  if (query.cursor !== undefined) {
    required(z.string().min(1).max(2048).regex(/^[A-Za-z0-9_-]+$/), query.cursor);
    const decoded = Buffer.from(query.cursor, 'base64url').toString('utf8');
    if (!decoded.startsWith(fingerprint + ':') || decoded.length <= 17) throw new InvalidInput();
    after = decoded.slice(17);
  }
  return { after, limit: Number(limit), cursor };
}

function page<Row, Item>(rows: Row[], limit: number, cursor: (row: Row) => string, item: (row: Row) => Item) {
  const visible = rows.slice(0, limit);
  return { items: visible.map(item), ...(rows.length > limit ? { nextCursor: cursor(visible.at(-1)!) } : {}) };
}

function publicRelease({ id, listingId, publishedAt, descriptor }: StoredKnowledgeRelease) {
  return { id, listingId, publishedAt, descriptor };
}
function publicListing({ id, listingId, teamId, title, summary }: StoredKnowledgeRelease) {
  return { id: listingId, publisherTeamId: teamId, title, summary, currentReleaseId: id };
}
function receipt({ failure, ...saved }: KnowledgeReceipt, status: 200 | 201 | 202) {
  return json({ ...saved, ...(failure ? { problem: { status: 422, title: failure } } : {}) }, status);
}

type Input = Parameters<MarketplaceCatalogProvider['handle']>[0];

export function knowledgeMarketplace(catalog: KnowledgeCatalog, storage: KnowledgeStorage,
  project: KnowledgeMarketplaceBinding['project']): MarketplaceCatalogProvider {
  const app = new Hono<{ Bindings: { input: Input } }>();
  const publisher = (request: Request, teamId: string) => {
    const credential = /^Bearer (kp_[A-Za-z0-9_-]{43})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    return credential && catalog.authorize(teamId, digest(credential));
  };
  async function withGrant(request: Request, team: string, invoke: (grant: KnowledgeGrant) => Promise<Response>) {
    const grant = await publisher(request, required(id, team));
    return grant ? invoke(grant) : forbidden();
  }
  async function owner(input: Input, team: string, invoke: (teamId: string) => Promise<Response>) {
    const teamId = required(id, team);
    const status = await input.authorizeTeamOwner(teamId);
    return status === 200 ? invoke(teamId) : problem(status, 'Team owner access is required');
  }

  async function list(query: Record<string, string>) {
    const term = query.q === undefined ? undefined : required(named(140), query.q);
    const { after, limit, cursor } = window(query, ['list', term]);
    const rows = await catalog.listings({ after: after && required(id, after), limit: limit + 1, query: term });
    return json(page(rows, limit, row => cursor(row.listingId), publicListing));
  }
  async function readRelease(listingId: string, releaseId: string) {
    const row = await catalog.release(required(id, releaseId), required(id, listingId));
    return row ? json(publicRelease(row)) : missing();
  }

  // Platfolio's generic read operation exposes only this fixed set of public reads to MCP.
  app.get('/read', async ({ req }) => {
    const query = req.query();
    if (query.releaseId && !query.listingId) throw new InvalidInput();
    if (query.listingId && query.releaseId) return readRelease(query.listingId, query.releaseId);
    if (!query.listingId) return list(query);
    const row = await catalog.listing(required(id, query.listingId));
    return row ? json(publicListing(row)) : missing();
  });
  app.get('/knowledge', ({ req }) => list(req.query()));
  app.get('/knowledge/search', async ({ req }) => {
    const query = req.query();
    const q = required(named(140), query.q);
    const pinned = query.releaseId === undefined ? undefined : required(id, query.releaseId);
    const { after, limit, cursor } = window(query, ['search', q, pinned]);
    const [previousListing, previousRelease, previousIndex, extra] = after?.split(':') ?? [];
    if (after && (!id.safeParse(previousListing).success || !id.safeParse(previousRelease).success ||
        !previousIndex || !/^\d{1,3}$/.test(previousIndex) || extra !== undefined)) throw new InvalidInput();

    const hits: { listingId: string; releaseId: string; edition: StoredKnowledgeRelease['descriptor']['editions'][number]; snippet: string; index: number }[] = [];
    const first = pinned ? await catalog.release(pinned) : previousListing ? await catalog.listing(previousListing) : undefined;
    if (pinned && !first) return missing();
    if (first && after && pinned && (first.listingId !== previousListing || first.id !== previousRelease)) throw new InvalidInput();
    async function search(row: StoredKnowledgeRelease) {
      const matches = await catalog.search(row.id, q);
      const current = pinned ? await catalog.release(row.id, row.listingId) : await catalog.listing(row.listingId);
      if (current?.id !== row.id) return;
      const start = row.id === previousRelease ? Number(previousIndex) + 1 : 0;
      for (const hit of matches) {
        const edition = row.descriptor.editions[hit.index];
        if (!edition || hit.index < start) continue;
        hits.push({ listingId: row.listingId, releaseId: row.id, edition, snippet: hit.snippet, index: hit.index });
        if (hits.length > limit) return;
      }
    }
    if (first && (pinned || previousIndex !== '100')) await search(first);
    let resumeAfter: StoredKnowledgeRelease | undefined;
    if (!pinned && hits.length <= limit) {
      const rows = await catalog.listings({ after: previousListing, limit: 21 });
      for (const row of rows.slice(0, 20)) {
        await search(row);
        if (hits.length > limit) break;
        if (rows.length > 20) resumeAfter = row;
      }
    }
    const result = page(hits, limit, hit => cursor([hit.listingId, hit.releaseId, hit.index].join(':')), ({ index, ...hit }) => hit);
    return json(!result.nextCursor && resumeAfter
      ? { ...result, nextCursor: cursor([resumeAfter.listingId, resumeAfter.id, 100].join(':')) } : result);
  });
  app.get('/knowledge/:listing', async ({ req }) => {
    const row = await catalog.listing(required(id, req.param('listing')));
    return row ? json(publicListing(row)) : missing();
  });
  app.get('/knowledge/:listing/releases', async ({ req }) => {
    const listingId = required(id, req.param('listing'));
    if (!await catalog.listing(listingId)) return missing();
    const { after, limit, cursor } = window(req.query(), ['releases', listingId]);
    return json(page(await catalog.releases(listingId, { after: after && required(id, after), limit: limit + 1 }),
      limit, row => cursor(row.id), publicRelease));
  });
  app.get('/knowledge/:listing/releases/:release', ({ req }) => readRelease(req.param('listing'), req.param('release')));
  app.get('/knowledge/:listing/releases/:release/artifact', async ({ req }) => {
    const row = await catalog.release(required(id, req.param('release')), required(id, req.param('listing')));
    if (!row) return missing();
    const { id: releaseId, listingId: releaseListingId, descriptor, location } = row;
    const bytes = await storage.read({ listingId: releaseListingId, releaseId, descriptor, location });
    if (!await catalog.release(row.id, row.listingId)) return missing();
    return new Response(Uint8Array.from(bytes), { headers: { ...headers, 'Content-Type': 'application/xml',
      'Content-Length': String(bytes.byteLength), 'Content-Disposition': 'attachment; filename="collection.xml"',
      'X-Content-Type-Options': 'nosniff' } });
  });

  app.post('/teams/:team/knowledge-publisher-grants', ({ req, env }) => owner(env.input, req.param('team'), async teamId => {
    const key = required(requestKey, req.header('Idempotency-Key'));
    const input = await readJson(req.raw, grantInput);
    const origin = new URL(input.sourceOrigin);
    if (origin.href !== origin.origin + '/') throw new InvalidInput();
    const grantId = randomUUID();
    const credential = 'kp_' + randomBytes(32).toString('base64url');
    const granted = await catalog.grant({ id: grantId, teamId, sourceInstallationId: input.sourceInstallationId,
      sourceOrigin: origin.origin }, digest(credential), key);
    return granted ? json({ id: grantId, credential }, 201) : problem(409, 'An equivalent or active grant already exists');
  }));
  app.delete('/teams/:team/knowledge-publisher-grants/:grant', ({ req, env }) => owner(env.input, req.param('team'),
    async teamId => await catalog.revoke(teamId, required(id, req.param('grant'))) ? empty() : missing()));
  app.delete('/teams/:team/knowledge-releases/:release', ({ req, env }) => owner(env.input, req.param('team'),
    async teamId => await catalog.withdraw(teamId, required(id, req.param('release'))) ? empty() : missing()));

  app.post('/teams/:team/knowledge-publications', ({ req }) => withGrant(req.raw, req.param('team'), async grant => {
    const input = await readJson(req.raw, offer);
    const { descriptor } = input;
    if (descriptor.sourceInstallationId !== grant.sourceInstallationId ||
        ![descriptor.citation, ...descriptor.editions.map(edition => edition.citation)]
          .every(citationUrl => new URL(citationUrl).origin === grant.sourceOrigin)) {
      return problem(403, 'Release citations must belong to the publishing TreeSeed installation');
    }
    const row = await catalog.begin(grant, input, required(requestKey, req.header('Idempotency-Key')));
    return row === 'conflict' ? problem(409, 'Publication intent changed') : row ? receipt(row, 201) : forbidden();
  }));
  app.get('/teams/:team/knowledge-publications/:id', ({ req }) => withGrant(req.raw, req.param('team'), async grant => {
    const row = await catalog.receipt(grant, required(id, req.param('id')));
    return row ? receipt(row, 200) : missing();
  }));
  app.put('/teams/:team/knowledge-publications/:id/artifact', ({ req }) => withGrant(req.raw, req.param('team'), async grant => {
    required(requestKey, req.header('Idempotency-Key'));
    if (req.header('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== 'application/xml') throw new InvalidInput();
    const xml = await readBytes(req.raw, maxXml);
    const row = await catalog.upload(grant, required(id, req.param('id')), xml);
    return row === 'invalid' ? problem(422, 'The XML differs from the reviewed checksum or length') : row ? receipt(row, 202) : missing();
  }));
  app.put('/teams/:team/knowledge-releases/:release/withdrawal', ({ req }) => withGrant(req.raw, req.param('team'), async grant => {
    required(requestKey, req.header('Idempotency-Key'));
    return await catalog.withdraw(grant.teamId, required(id, req.param('release')), grant) ? empty() : missing();
  }));

  app.onError(error => error instanceof InvalidInput ? problem(400, 'Check the Knowledge request') : problem(503, 'Knowledge is unavailable'));
  app.notFound(missing);
  return {
    handle(input) {
      const url = new URL(input.request.url);
      url.pathname = input.path;
      return Promise.resolve(app.fetch(new Request(url, input.request), { input }));
    },
    async reconcile() {
      const work = await catalog.claim();
      if (!work) return;
      try {
        const projected = await project(work.input, work.xml);
        if (!projected.ok) {
          await catalog.complete(work, { failure: projected.reason });
          return;
        }
        const location = await storage.stage({ listingId: work.listingId, releaseId: work.releaseId,
          descriptor: work.input.descriptor }, work.xml);
        await catalog.complete(work, { location, editions: projected.editions });
      } catch (error) {
        await catalog.complete(work, error instanceof KnowledgeArtifactMismatch
          ? { failure: 'Retained Knowledge export differs from the reviewed XML' } : 'retry');
      }
    },
  };
}
