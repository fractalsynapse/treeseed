import type { SharedPageContext } from './context.ts';
import { hasCapability, type SharedPageClient } from './default-page-client.ts';
import { createWorkspaceEntry } from './workspace-entry.ts';

type Pages = Pick<SharedPageContext, 'entry' | 'unavailable' | 'workspaceEntry' | 'administration' | 'search' | 'home' | 'group' | 'invitations' | 'notices'>;
type Page<T> = { items: T[]; nextCursor: string | null };
type Row = { path: string; title: string; caption?: string };
type SearchHit = Row & { target: { type: string } };
type Task = { path: string; title: string; caption?: string; candidateNumber?: number };

export function defaultWorkspacePages(client: SharedPageClient, csrf: (request: Request) => string): Pages {
  const { path, endpoint, read, request, actor, scopes } = client;
  const workspace = path('workspace', '/work');
  const signIn = path('sign-in', '/auth/sign-in');
  const knowledge = path('knowledge', '/work/books');
  const searchPath = path('search', '/work/search');
  const administrationPath = path('administration', '/work/administration');
  const scoped = (url: string, id: string) => url + '?' + new URLSearchParams({ teamId: id });
  const workspaceEntry = createWorkspaceEntry<{ displayName: string; capabilities: string[] }>(async input => {
    const account = await actor(input);
    return account ? Response.json({ displayName: account.displayName, capabilities: account.capabilities }) : new Response(null, { status: 401 });
  }, signIn);
  const sections = [
    { title: 'Workspace settings', caption: 'Manage the workspace name and branding.', href: path('admin-organization', '/work/branding'), capability: 'workspace:admin' },
    { title: 'Identity connections', caption: 'Manage identity providers and review account recovery.', href: path('admin-identity', ''), capability: 'identity:admin' },
    { title: 'Publications', caption: 'Review and manage public editions.', href: path('admin-publications', '/work/collections'), capability: 'publication:manage' },
    { title: 'Historical knowledge', caption: 'Review backups, exports and imports.', href: path('knowledge-xml-admin', '/work/transfers'), capability: 'workspace:admin' },
    { title: 'Audit log', caption: 'Review changes in the workspace.', href: path('admin-audit', ''), capability: 'audit:read' },
  ].filter(section => section.href);
  return {
    entry: { workspace, signIn, signedIn: async input => Boolean(await actor(input)) },
    unavailable: { path: path('not-found', '/404'), home: { href: workspace, label: 'Workspace' }, library: { href: '/', label: 'Public library' } },
    workspaceEntry,
    administration: { summary: 'Manage workspace settings, access, and publishing.', navigationLabel: 'Workspace administration', links: sections, priority: async () => undefined },
    search: {
      path: searchPath, storageKey: 'treeseed:workspace-search', recordKinds: { book: 'Books' },
      editions: { effective: 'Current editions', historical: 'Earlier editions', draft: 'Drafts', any: 'All editions' }, defaultEdition: 'effective',
      allowed: hasCapability('knowledge:read'), scopes,
      async read(input, filters) {
        const response = await request(input, 'search', undefined, filters);
        if (!response.ok) return { status: response.status };
        const result = await response.json() as Page<SearchHit>;
        return { status: response.status, nextCursor: result.nextCursor,
          items: result.items.map(hit => ({ ...hit, kind: hit.target.type })) };
      },
    },
    home: {
      workspaceName: 'TreeSeed', library: knowledge,
      async read(input) {
        const [model, groups] = await Promise.all([read<{ tasks: Task[] }>(input, 'getWorkHome'), scopes(input)]);
        if (!model) return;
        return { editorial: false, limited: false, hasSecondaryPanel: false, presentation: undefined,
          drafts: model.tasks.map(task => ({ ...task, caption: task.caption ?? (task.candidateNumber ? `Edition ${task.candidateNumber}` : undefined) })),
          groups: groups.map(group => ({ name: group.name, path: '/work/groups/' + encodeURIComponent(group.id) })) };
      },
    },
    group: {
      parameter: path('team', '/work/groups/{group}').match(/[\[{]([^\]}]+)/)?.[1] ?? 'group',
      home: workspace, search: id => scoped(searchPath, id), library: id => scoped(knowledge, id),
      async read(input, id) {
        const group = (await scopes(input)).find(group => group.id === id);
        if (!group) return;
        const books = await read<Page<Row>>(input, 'listDocuments', undefined, new URLSearchParams({ teamId: id }));
        return { name: group.name, items: (books?.items ?? []).map(book => ({ ...book, caption: book.caption ?? '' })) };
      },
    },
    invitations: {
      path: path('invitations', '/work/invitations'), storageKey: 'treeseed:invitations',
      present: () => ({ back: { href: workspace, label: 'Workspace' }, limited: false, compact: false,
        heading: 'Invitations', introduction: 'Review invitations to join working groups.', empty: 'No invitations need your attention.', section: 'Your invitations' }),
      async read(input, cursor) {
        return endpoint('listInvitations') ? read<Page<Row>>(input, 'listInvitations', undefined, cursor ? new URLSearchParams({ cursor }) : undefined) : undefined;
      },
    },
    notices: {
      path: path('notices', '/work/account/notices'), preferences: path('account', '/work/account'), storageKey: 'treeseed:notices',
      csrf,
      async read(input, _account, cursor) {
        type Item = NonNullable<Awaited<ReturnType<Pages['notices']['read']>>>['items'][number];
        const result = await read<Page<Item & { topic?: string; recorded_at?: string; read_at?: string | null; slug?: string }>>(input, 'listNotices', undefined, cursor ? new URLSearchParams({ cursor }) : undefined);
        return result && { ...result, items: result.items.map(item => {
          const createdAt = item.createdAt ?? item.recorded_at;
          return { ...item, createdAt: createdAt ?? '', readAt: item.readAt ?? item.read_at ?? null,
            topicLabel: item.topicLabel ?? (item.topic === 'withdrawn' ? 'Release withdrawn' : 'Release published'),
            path: item.path ?? (item.slug && item.topic !== 'withdrawn' ? '/read/' + encodeURIComponent(item.slug) : undefined),
            timeLabel: item.timeLabel ?? (createdAt ? new Date(createdAt).toLocaleDateString('en', { dateStyle: 'medium' }) : ''),
            action: endpoint('markNoticeRead', { noticeId: item.id }),
          };
        }) };
      },
    },
  };
}
