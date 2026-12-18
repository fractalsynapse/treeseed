import type { Context } from 'cordis';
import type { publishingIdentity } from '../../../../packages/access/src/publishing-identity.ts';
import { brandSlots } from '../../../../packages/workspace/src/branding-contract.ts';
import { PublishingError } from '../../../../packages/runtime/src/record-input.ts';
import type {} from '../../../../packages/workspace/src/publishing-branding.ts';
import type { NativeHandler } from '../../../../packages/sdk/src/sdk.ts';

const settingsPath = '/work/branding/settings';
export function brandBrowser(origin: URL, branding: Context['publishingBranding'], identity: Awaited<ReturnType<typeof publishingIdentity>>,
  cookie: (request: Request) => string | undefined) {
  const actor = (request: Request) => identity.actor(cookie(request));
  async function page(request: Request) {
    if (!(await actor(request))?.administrator) return null;
    return { initial: await branding.profile(), readEndpoint: settingsPath, csrf: '',
      endpoints: { logo: settingsPath + '/logo', wordmark: settingsPath + '/wordmark', favicon: settingsPath + '/favicon' } };
  }
  const write: NativeHandler = async (request, params) => {
    try {
      const principal = await actor(request);
      if (request.headers.get('Origin') !== origin.origin || !principal?.administrator) throw new PublishingError(403, 'Branding administration is required.');
      const slot = brandSlots.find(item => item === params.asset);
      const revision = Number(new URL(request.url).searchParams.get('expectedRevision'));
      if (!slot || !Number.isSafeInteger(revision) || revision < 1) throw new PublishingError(400, 'Choose an asset and review the current settings.');
      let bytes: Buffer | undefined;
      if (request.method === 'PUT') {
        if (request.headers.get('Content-Type') !== 'image/png') throw new PublishingError(422, 'Choose a PNG up to 1 MiB.');
        const chunks: Uint8Array[] = [];
        let size = 0;
        if (request.body) for await (const chunk of request.body) {
          size += chunk.length;
          if (size > 1_048_576) throw new PublishingError(422, 'Choose a PNG up to 1 MiB.');
          chunks.push(chunk);
        }
        bytes = Buffer.concat(chunks);
      }
      return Response.json(await branding.save(principal, slot, revision, bytes));
    } catch (error) {
      if (error instanceof PublishingError) return Response.json({ message: error.message }, { status: error.status });
      return Response.json({ message: 'The branding service is temporarily unavailable.' }, { status: 503 });
    }
  };
  const handlers: Record<string, NativeHandler> = {
    'publishing-brand-settings': async request => (await actor(request))?.administrator
      ? Response.json(await branding.profile()) : Response.json({ message: 'Branding unavailable.' }, { status: 404 }),
    'publishing-brand-save': write,
    'publishing-brand-remove': write,
    'publishing-brand-image': async (_request, params) => {
      const slot = brandSlots.find(item => item === params.asset);
      return slot && /^[0-9a-f]{64}$/.test(params.digest ?? '') && await branding.read(slot, params.digest!)
        || new Response(null, { status: 404 });
    },
  };
  return { page, handlers };
}
