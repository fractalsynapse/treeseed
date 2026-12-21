import type { Context } from 'cordis';
import { fetchMountedOperation } from '../../../../packages/runtime/src/application.ts';
import { readProductContracts } from '../../../../packages/runtime/src/profile.ts';
import { expandPath } from '../paths.ts';
import type {} from '../../../../packages/access/src/default-workspace-access.ts';

export function sharedPageClient(ctx: Context) {
  const { catalogs, catalogFragments, routes } = ctx.treeseedProfile;
  const operations = catalogs ? readProductContracts(catalogs, catalogFragments).operations : undefined;
  const path = (id: string, fallback: string) => routes.find(route => route.id === id)?.pattern ?? fallback;
  function endpoint(id: string, params: Record<string, string> = {}) {
    const method = operations?.get(id);
    if (!method) return undefined;
    const template = method.path.startsWith('/api/') ? method.path : '/api' + method.path;
    return template.replace(/\{([^}]+)\}/g, (parameter, name: string) =>
      Object.hasOwn(params, name) ? expandPath(parameter, params) : parameter);
  }
  async function request(input: Request, id: string, params?: Record<string, string>, query?: URLSearchParams) {
    const url = endpoint(id, params);
    if (!url || url.includes('{')) return new Response(null, { status: 404 });
    return fetchMountedOperation(input, query?.size ? url + '?' + query : url);
  }
  async function read<T>(input: Request, id: string, params?: Record<string, string>, query?: URLSearchParams) {
    const response = await request(input, id, params, query);
    return response.ok ? await response.json() as T : undefined;
  }
  const sessions = new WeakMap<Request, ReturnType<NonNullable<Context['publishingAccess']>['workspaceActor']>>();
  function actor(input: Request) {
    let session = sessions.get(input);
    if (!session) {
      session = ctx.get('publishingAccess')?.workspaceActor(input) ?? Promise.resolve(undefined);
      sessions.set(input, session);
    }
    return session;
  }
  async function scopes(input: Request) {
    const account = await actor(input);
    const directory = ctx.get('publishingWorkingGroups');
    return account && directory ? directory.groups(account) : [];
  }
  return { path, endpoint, request, read, actor, scopes };
}

export type SharedPageClient = ReturnType<typeof sharedPageClient>;
export const hasCapability = (capability: string) => (account: { capabilities: string[] }) => account.capabilities.includes(capability);
