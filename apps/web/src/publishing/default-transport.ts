import { definePlugin } from '../../../../packages/sdk/src/sdk.ts';
import type { TransportPolicy } from '../../../../packages/sdk/src/sdk.ts';
import { readProductContracts } from '../../../../packages/runtime/src/profile.ts';
import { publishingOrigin } from '../../../../packages/runtime/src/config.ts';
import { PublishingError } from '../../../../packages/runtime/src/record-input.ts';
import { RequestProblem } from '../../../api/src/gateway.ts';
import { KnowledgeFileError } from '../../../../packages/knowledge/src/xml/read.ts';
import { validBrowserCsrf } from '../../../../packages/access/src/session-tokens.ts';
import type {} from '../../../../packages/access/src/default-workspace-access.ts';
import { createWorkspaceTransport } from '../../../api/src/workspace-transport.ts';

export default definePlugin({
  transport(ctx): TransportPolicy<never> {
    const workspace = ctx.get('workspaceTransport');
    if (workspace) {
      const { catalogs, catalogFragments } = ctx.treeseedProfile;
      if (!catalogs) throw new Error('Workspace transport requires a product catalog.');
      return createWorkspaceTransport(workspace, readProductContracts(catalogs, catalogFragments).operations);
    }
    const origin = publishingOrigin();
    const methods = ctx.treeseedProfile.catalogs && readProductContracts(ctx.treeseedProfile.catalogs, ctx.treeseedProfile.catalogFragments).operations;
    const protectedActor = (id: string) => {
      const actor = methods?.get(id)?.operation['x-policy'].actor;
      return actor && actor !== 'public' && actor !== 'browser_context';
    };
    type Actor = NonNullable<Awaited<ReturnType<NonNullable<ReturnType<typeof access>>['workspaceActor']>>>;
    function access() { return ctx.get('publishingAccess'); }
    const transport: TransportPolicy<Actor> = {
      origin,
      host: process.env.HOST ?? '127.0.0.1',
      port: Number(process.env.PORT ?? (origin.port || (origin.protocol === 'https:' ? 443 : 80))),
      operations: {
        problem: (status, code, message) => new RequestProblem(status, code === 'invalid_input' ? code : 'invalid_request', message),
        authorize(method, actor) {
          if (!protectedActor(method.operation.operationId)) return;
          const policy = method.operation['x-policy'];
          if (!actor) throw new RequestProblem(401, 'invalid_request', 'Sign in to continue.');
          if (policy.actor === 'integration' || !actor.capabilities.includes(policy.capability)) {
            throw new RequestProblem(403, 'invalid_request', 'This capability is unavailable to the current participant.');
          }
        },
        verifyRequest(method, actor, input) {
          if (!actor || method.operation['x-policy'].effect === 'read') return;
          const submitted = input.header['X-CSRF-Token'];
          if (!validBrowserCsrf(actor.csrfToken, typeof submitted === 'string' ? submitted : null)) {
            throw new RequestProblem(403, 'invalid_request', 'The browser proof is invalid.');
          }
        },
      },
      http: {
        prefix: '/', mount: '/api',
        operationPath(method) {
          if (method.path.startsWith('/api/') || method.operation['x-policy'].actor === 'browser_context') return method.path;
          return '/api' + method.path;
        },
        notFound: { message: 'Release unavailable.' },
        async actor(context, id) {
          if (!protectedActor(id)) return null;
          context.header('Cache-Control', 'private, no-store');
          return await access()?.workspaceActor(context.req.raw) ?? null;
        },
        problem: error => error instanceof PublishingError || error instanceof RequestProblem || error instanceof KnowledgeFileError ? { status: error.status, body: { message: error.message } } : undefined,
      },
      mcp: {
        path: '/mcp', name: 'treeseed', version: '0.1.0', origin,
        problem: error => error instanceof PublishingError ? { message: error.message } : undefined,
      },
    };
    return transport as TransportPolicy<never>;
  },
});
