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
