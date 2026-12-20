import { keycloakPasswordReset } from '../../../../packages/access/src/identity.ts';

type WorkspaceEntry<Account> = { account?: Account; redirect?: string; unavailable?: true };
type SessionRead<Account> = { account: Account } | { status: number };

export function createWorkspaceEntry<Account>(fetchSession: (request: Request) => Promise<Response>, signInPath: string) {
  const sessions = new WeakMap<Request, Promise<SessionRead<Account>>>();

  async function readSession(request: Request): Promise<SessionRead<Account>> {
    const response = await fetchSession(request);
    return response.ok ? { account: await response.json() as Account } : { status: response.status };
  }

  return async function workspaceEntry(request: Request, url: URL): Promise<WorkspaceEntry<Account>> {
    let read = sessions.get(request);
    if (!read) {
      read = readSession(request);
      sessions.set(request, read);
    }
    const result = await read;
    if ('account' in result) return result;
    if (result.status === 401) {
      const query = new URLSearchParams({ continue: url.pathname + url.search });
      return { redirect: `${signInPath}?${query}` };
    }
    return { unavailable: true };
  };
}

export function workspacePageContext<Profile extends { branding?: { wordmarkPath?: string } }, Account, Locals extends object, Pages>(
  config: {
    origin: URL;
    issuer: URL;
    clientId: string;
    mcpPath: string;
    sessionPath: string;
    signInPath: string;
    recoveryPath: string;
    workspacePath: string;
    brokerLabels: ReadonlyMap<string, string>;
  },
  policy: {
    before?(path: string): Promise<Response | undefined>;
    profile(): Promise<Profile>;
    wordmarkTreatment?(digest: string): Promise<{ brightness: number; contrast: number } | undefined>;
    workspaceEntry(request: Request, url: URL): Promise<WorkspaceEntry<Account>>;
    locals(path: string, showProvider: boolean, passwordReset: string): Promise<Locals>;
    pages(locals: Locals & { mcpEndpoint: string; publicProfile: Profile; wordmarkTreatment?: { brightness: number; contrast: number } }): Pages;
  },
) {
  const mcpEndpoint = new URL(config.mcpPath, config.origin).href;
  const passwordReset = keycloakPasswordReset(config.issuer, config.clientId).href;
  return async function render(request: Request) {
    const url = new URL(request.url);
    const path = url.pathname;
    const response = await policy.before?.(path);
    if (response) return response;
    const showProvider = path === config.signInPath || path === config.recoveryPath;
    const publicProfile = await policy.profile();
    const digest = publicProfile.branding?.wordmarkPath?.split('/').at(-1);
    const wordmarkTreatment = digest ? await policy.wordmarkTreatment?.(digest) : undefined;
    const locals = { mcpEndpoint, publicProfile, wordmarkTreatment, ...await policy.locals(path, showProvider, passwordReset),
      ...(showProvider ? { signInBrokerLabels: config.brokerLabels } : {}) };
    const sharedPages = policy.pages(locals);
    if (path === config.workspacePath || path.startsWith(config.workspacePath + '/')) {
      const entry = await policy.workspaceEntry(request, url);
      return { ...locals, sharedPages, workspaceAccount: entry.account, sessionPath: config.sessionPath };
    }
    return { ...locals, sharedPages };
  };
}
