import type { Context } from 'cordis';
import { parse } from 'hono/utils/cookie';
import { definePlugin, type NativeHandler, type NativeRoute } from '../../../../packages/sdk/src/sdk.ts';
import { publishingOrigin } from '../../../../packages/runtime/src/config.ts';
import { PublishingError } from '../../../../packages/runtime/src/record-input.ts';
import { invalidEvidence, maxEvidenceFile, unavailableEvidence, type EvidenceData, type EvidenceFields, type EvidenceType }
  from '../../../../packages/knowledge/src/evidence-input.ts';
import type {} from '../../../../packages/knowledge/src/publishing-evidence.ts';
import type {} from '../../../../packages/access/src/identity-plugin.ts';
import type {} from '../../../../packages/publication/src/collections.ts';
import { verifyReleaseMedia } from '../../../../packages/publication/src/collection-public-projection.ts';

const native: NativeRoute[] = [
  {id: 'publishing-evidence-list', method: 'GET', path: '/work/groups/{group}/evidence', forPage: 'publishing-sources'},
  {id: 'publishing-evidence-change', method: 'POST', path: '/work/groups/{group}/evidence', forPage: 'publishing-sources'},
  {id: 'publishing-evidence-file', method: 'GET', path: '/work/media/{revision}', forPage: 'publishing-media'},
  {id: 'publishing-evidence-public-file', method: 'GET', path: '/read/{slug}/{release}/media/{revision}', forOperation: 'getPublishedRelease'},
];

const responseHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

export function fileResponse(request: Request, data: EvidenceData, bytes: Buffer) {
  const filename = encodeURIComponent(data.filename ?? 'File').replace(/['()*]/g,
    char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
  const headers = new Headers({ ...responseHeaders, 'Content-Type': data.mime!,
    'Content-Disposition': (data.mime?.startsWith('image/') || data.mime?.startsWith('video/') ? 'inline' : 'attachment') + "; filename*=UTF-8''" + filename,
    'Accept-Ranges': 'bytes', 'Content-Security-Policy': "default-src 'none'; sandbox" });
  const range = request.headers.get('Range');
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const start = match?.[1] ? Number(match[1]) : Math.max(0, bytes.length - Number(match?.[2] ?? 0));
    const end = match?.[1] && match[2] ? Math.min(bytes.length - 1, Number(match[2])) : bytes.length - 1;
    if (!match || !Number.isSafeInteger(start) || start > end) {
      headers.set('Content-Range', 'bytes */' + bytes.length);
      return new Response(null, { status: 416, headers });
    }
    headers.set('Content-Length', String(end - start + 1));
    headers.set('Content-Range', `bytes ${start}-${end}/${bytes.length}`);
    return new Response(new Uint8Array(bytes.subarray(start, end + 1)), { status: 206, headers });
  }
  headers.set('Content-Length', String(bytes.length));
  return new Response(new Uint8Array(bytes), { headers });
}

async function limitedForm(request: Request) {
  const limit = maxEvidenceFile + 65_536;
  if (Number(request.headers.get('Content-Length')) > limit) throw invalidEvidence('Choose a file up to 16 MiB.');
  const stream = request.body?.getReader();
  if (!stream) throw invalidEvidence();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await stream.read();
    if (done) break;
    if ((size += value.length) > limit) {
      await stream.cancel();
      throw invalidEvidence('Choose a file up to 16 MiB.');
    }
    chunks.push(value);
  }
  try {
    return await new Response(new Uint8Array(Buffer.concat(chunks)), {
      headers: { 'Content-Type': request.headers.get('Content-Type') ?? '' },
    }).formData();
  } catch { throw invalidEvidence(); }
}

function evidenceWeb(ctx: Context) {
  const origin = publishingOrigin();
  const service = ctx.publishingEvidence;
  let identity: ReturnType<Context['publishingIdentity']> | undefined;
  const actor = async (request: Request) => {
    identity ??= ctx.publishingIdentity(origin);
    const user = await (await identity).actor(parse(request.headers.get('cookie') ?? '', 'treeseed_session').treeseed_session);
    if (!user) throw new PublishingError(403, 'Sign in to open this working group.');
    return user;
  };
  const json = (value: unknown, status = 200) => Response.json(value, { status, headers: responseHeaders });

  const handlers: Record<string, NativeHandler> = {
    'publishing-evidence-list': async (request, params) => {
      const principal = await actor(request);
      const group = params.group!;
      const options = Object.fromEntries(new URL(request.url).searchParams);
      if (options.kind === 'details') return json(await service.details(principal, group, options.id ?? '', options.page));
      if (options.kind === 'edition') {
        const q = options.q?.slice(0, 160).toLowerCase() ?? '';
        const editions = (await ctx.publishingBooks.groupEditions(principal, group)).filter(book => book.title.toLowerCase().includes(q));
        return json({ items: editions.slice(0, 100).map(book => ({ id: book.id, revision: book.id, title: book.title + ' · Edition ' + book.number,
          type: 'source' })), folders: [], more: false });
      }
      const kind = options.kind as EvidenceType;
      if (!['file', 'source', 'passage', 'folder'].includes(kind)) throw invalidEvidence();
      return json(await service.library(principal, group, kind, options));
    },
    'publishing-evidence-change': async (request, params) => {
      if (request.headers.get('Origin') !== origin.origin) throw new PublishingError(403, 'Reopen the workspace to make changes.');
      const principal = await actor(request);
      await ctx.publishingWorkingGroups.requireRole(ctx.publishingDatabase, principal, params.group!, 'editor');
      const form = await limitedForm(request);
      let input: EvidenceFields;
      try {
        const payload = JSON.parse(String(form.get('payload') ?? '{}'));
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw invalidEvidence();
        input = payload;
      } catch { throw invalidEvidence(); }
      const upload = form.get('file');
      const bytes = upload instanceof File ? Buffer.from(await upload.arrayBuffer()) : undefined;
      if (upload instanceof File) input = { ...input, filename: upload.name, mime: upload.type };
      return json(await service.save(principal, params.group!, input, bytes));
    },
    'publishing-evidence-file': async (request, params) => {
      const row = await service.readFile(await actor(request), params.revision!);
      return fileResponse(request, row.data, row.bytes);
    },
    'publishing-evidence-public-file': async (request, params) => {
      const release = await ctx.publishingCollections.publicRelease(params.slug!, params.release!);
      const file = release.media?.find(entry => entry.revision === params.revision);
      if (release.media && !file) throw unavailableEvidence();
      const row = file ? await verifyReleaseMedia(service, file) : await service.publicFile(params.revision!, release.manifest);
      return fileResponse(request, row.data, row.bytes);
    },
  };

  async function page(request: Request, id: string) {
    try {
      const user = await actor(request);
      const group = (await ctx.publishingWorkingGroups.groups(user)).find(group => group.id === id);
      if (!group) throw unavailableEvidence();
      return { name: group.name, canEdit: group.role !== 'reader' };
    } catch (error) {
      if (error instanceof PublishingError) return null;
      throw error;
    }
  }
  return { page, handlers: Object.fromEntries(Object.entries(handlers).map(([id, handle]): [string, NativeHandler] =>
    [id, async (request, params) => {
      try { return await handle(request, params); }
      catch (error) {
        if (error instanceof PublishingError) return json({ message: error.message }, error.status);
        console.error('TreeSeed evidence request failed', error);
        return json({ message: 'The library is temporarily unavailable.' }, 503);
      }
    }])) };
}

export type EvidencePage = ReturnType<typeof evidenceWeb>['page'];

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingEvidence', 'publishingIdentity', 'publishingWorkingGroups', 'publishingBooks', 'publishingCollections', 'publishingDatabase'],
  routes: [
    {id: 'publishing-sources', pattern: '/work/groups/[group]/sources', entrypoint: './../pages/publishing-sources.astro'},
    {id: 'publishing-source', pattern: '/work/groups/[group]/sources/[source]', entrypoint: './../pages/publishing-sources.astro'},
    {id: 'publishing-media', pattern: '/work/groups/[group]/media', entrypoint: './../pages/publishing-sources.astro'},
  ],
  native,
  nativeHandlers(ctx) { return evidenceWeb(ctx).handlers; },
  requestContext(ctx) {
    const web = evidenceWeb(ctx);
    return async () => ({ publishingEvidencePage: web.page });
  },
});
