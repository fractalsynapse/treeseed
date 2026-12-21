import type { SharedPageContext } from './context.ts';
import type { Project } from './project-types.ts';
import { hasCapability, type SharedPageClient } from './default-page-client.ts';

type Pages = Pick<SharedPageContext, 'agents' | 'authority' | 'projects' | 'audit'>;
type Result<Read extends (...args: never[]) => Promise<unknown>> = NonNullable<Awaited<ReturnType<Read>>>;
type Event = { id: string; action?: string; eventType?: string; recordedAt?: string; createdAt?: string };
const date = (value: string) => new Date(value).toLocaleDateString('en', { dateStyle: 'medium', timeZone: 'UTC' });
const cursorQuery = (cursor: string | null) => cursor ? new URLSearchParams({ cursor }) : undefined;

export function defaultManagementPages(client: SharedPageClient, csrf: (request: Request) => string): Pages {
  const { path, endpoint, request, read, scopes, actor } = client;
  const api = (id: string, params?: Record<string, string>) => endpoint(id, params) ?? '';
  const administration = path('administration', '/work/administration');
  const directory = path('projects', '/work/projects');
  return {
    projects: {
      parameter: 'projectId', directory, createPath: path('project-new', directory + '/new'), storageKey: 'treeseed:projects',
      introduction: 'Find projects your working groups track.', emptyHint: 'Create a project to link your workspace to an external tracker.',
      titlePlaceholder: 'Project title', archiveConsequences: ['This project moves to the archived list.'], restoredMessage: 'Project restored.',
      createEndpoint: api('createProject'), canRead: hasCapability('progress:read'), canCreate: hasCapability('projects:manage'), csrf,
      referenceTime: () => new Date(), date, shortDate: date,
      list: (input, query) => read<Result<Pages['projects']['list']>>(input, 'listProjects', undefined, query),
      async read(input, projectId) {
        const response = await request(input, 'getProject', { projectId });
        return { status: response.status, data: response.ok ? await response.json() as Project : undefined };
      },
      async scopes(input) { return (await scopes(input)).filter(group => group.role !== 'reader'); },
      creationReturn: async () => undefined,
      readEndpoint: projectId => api('getProject', { projectId }), updateEndpoint: projectId => api('updateProject', { projectId }),
    },
    audit: {
      path: path('admin-audit', administration + '/audit'), administration, storageKey: 'treeseed:audit', allowed: hasCapability('audit:read'),
      filters: query => new URLSearchParams([...query].filter(([key]) => key !== 'cursor')),
      async read(input, filter, cursor) {
        const query = new URLSearchParams(filter);
        if (cursor) query.set('cursor', cursor);
        const result = await read<{ items: Event[]; nextCursor: string | null }>(input, 'listAuditEvents', undefined, query);
        return result && { caption: 'Review changes to workspace records.', events: result.items, nextCursor: result.nextCursor };
      },
    },
    agents: {
      path: path('agent-grants', '/work/account/agents'), mcpEndpoint: '/mcp', createEndpoint: api('createAgentGrant'),
      documentsEndpoint: api('listDocuments'), allowed: hasCapability('agents:manage'), canReadDocuments: hasCapability('knowledge:read'), csrf,
      permissions: [{ id: 'knowledge:read', label: 'Read knowledge' }, { id: 'knowledge:export', label: 'Export knowledge' }],
      defaultPermission: 'knowledge:read', quickPermissions: ['knowledge:read'], handoffPermissions: [], retainedLink: administration,
      retainedMessage: 'Review access in workspace administration.', briefInstruction: 'Limit each grant to the records and operations it needs.',
      handoffNote: 'Use the MCP endpoint with an authorized grant.',
      revokeEndpoint: grantId => api('revokeAgentGrant', { grantId }),
      list: (input, cursor) => read<Result<Pages['agents']['list']>>(input, 'listAgentGrants', undefined, cursorQuery(cursor)),
      groups: scopes,
      async document(input, documentId) {
        const result = await read<{ document: { id: string; title: string; path: string } }>(input, 'getDocument', { documentId });
        return result && { id: result.document.id, label: result.document.title, path: result.document.path };
      },
      documents: (input, query) => read<Result<Pages['agents']['documents']>>(input, 'listDocuments', undefined, query),
    },
    authority: {
      path: path('admin-authority', administration + '/authority'), administration, introduction: 'Review and assign permissions in the workspace.',
      createEndpoint: api('createAuthorityGrant'), optionPath: api('listAuthorityParticipantOptions'), allowed: hasCapability('authority:admin'), csrf,
      revokeEndpoint: grantId => api('revokeAuthorityGrant', { grantId }), labels: values => values.join(', '), groups: scopes,
      list: (input, query) => read<Result<Pages['authority']['list']>>(input, 'listAuthorityGrants', undefined, query),
      async participant(input, id) {
        const result = await read<{ items: { id: string; label: string }[] }>(input, 'listAuthorityParticipantOptions', undefined, new URLSearchParams({ id }));
        return result?.items.find(entry => entry.id === id);
      },
      async choices(input) {
        const account = await actor(input);
        return account?.administrator ? ['knowledge:read', 'knowledge:draft', 'knowledge:export', 'publication:manage'].map(value => ({ value, label: value })) : [];
      },
    },
  };
}
