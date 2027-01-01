import type { Context } from 'cordis';
import { parse } from 'hono/utils/cookie';
import { definePlugin, type NativeHandler, type NativeRoute } from '../../../../packages/sdk/src/sdk.ts';
import { publishingOrigin } from '../../../../packages/runtime/src/config.ts';
import { PublishingError } from '../../../../packages/runtime/src/record-input.ts';
import type {} from '../../../../packages/publication/src/collection-proposals.ts';
import { readAccountJson } from './account.ts';

const native: NativeRoute[] = [
  { id: 'publishing-proposal-data', method: 'GET', path: '/work/collections/{id}/proposal-data', forOperation: 'publishingCollection' },
  { id: 'publishing-proposal-change', method: 'POST', path: '/work/collections/{id}/proposal-data', forOperation: 'publishingCollection' },
];

function proposalHandler(ctx: Context): NativeHandler {
  const origin = publishingOrigin();
  const service = ctx.publishingCollectionProposals;
  let identity: ReturnType<Context['publishingIdentity']> | undefined;
  const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
  return async (request, params) => {
    try {
      if (request.method === 'POST' && request.headers.get('Origin') !== origin.origin) {
        throw new PublishingError(403, 'Reopen the workspace to make changes.');
      }
      identity ??= ctx.publishingIdentity(origin);
      const actor = await (await identity).actor(parse(request.headers.get('cookie') ?? '', 'treeseed_session').treeseed_session);
      if (!actor) throw new PublishingError(403, 'Sign in to work on this collection.');
      const id = params.id!;
      if (request.method === 'GET') {
        const filter = Object.fromEntries(new URL(request.url).searchParams);
        const result = await service.discover(actor, id, filter);
        if (filter.setup !== '1') return json(result);
        const proposal = result.proposal;
        const validation = proposal.editions.length ? await service.validate(actor, id, {
          revision: proposal.revision, base: proposal.base, editions: proposal.editions.map(edition => edition.id),
        }) : null;
        return json({ ...result, validation, agents: await service.agents(actor, id) });
      }
      const body = await readAccountJson(request).catch(() => null);
      if (body?.action === 'validate') return json(await service.validate(actor, id, body.proposal));
      if (body?.action === 'save') return json(await service.save(actor, id, body.proposal));
      if (typeof body?.agent === 'string' && (body.action === 'grant' || body.action === 'revoke')) {
        await service.setGrant(actor, id, body.agent, body.action === 'grant');
        return json(await service.agents(actor, id));
      }
      return json({ message: 'Choose a collection proposal action.' }, 422);
    } catch (error) {
      if (error instanceof PublishingError) return json({ message: error.message }, error.status);
      console.error('TreeSeed collection proposal request failed', error);
      return json({ message: 'The collection proposal is temporarily unavailable.' }, 503);
    }
  };
}

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingCollectionProposals', 'publishingIdentity'],
  native,
  nativeHandlers(ctx) {
    const handle = proposalHandler(ctx);
    return { 'publishing-proposal-data': handle, 'publishing-proposal-change': handle };
  },
});
