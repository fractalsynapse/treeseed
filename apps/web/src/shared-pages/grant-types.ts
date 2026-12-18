import type { NamedOption } from '../../../../packages/ui/src/workspace/NamedPicker.tsx';

type Account = { capabilities: string[] };
type Page<T> = { items: T[]; nextCursor: string | null };
type Group = { id: string; name: string };
type AuthorityGrant = { id: string; participantId: string; teamId: string | null; capabilities: string[]; state: string; revision: number };
export type AgentGrant = {
  id: string; agentId: string; agentLabel?: string; sponsorLabel?: string; teamId: string | null; targetIds: string[]; scopes: string[];
  expiresAt: string; revokedAt?: string | null; state: string; revision: number; retained?: { label: string; path: string }[];
};
export type AuthorityPages = {
  path: string; administration: string; introduction: string; related?: { label: string; path: string };
  createEndpoint: string; optionPath: string;
  allowed(account: Account): boolean;
  csrf(request: Request): string;
  revokeEndpoint(id: string): string;
  labels(capabilities: string[]): string;
  groups(request: Request): Promise<Group[] | undefined>;
  list(request: Request, query: URLSearchParams): Promise<Page<AuthorityGrant> | undefined>;
  participant(request: Request, id: string): Promise<NamedOption | undefined>;
  choices(request: Request, teamId: string): Promise<{ value: string; label: string }[]>;
};
export type AgentGrantPages = {
  path: string; mcpEndpoint: string; createEndpoint: string; documentsEndpoint: string;
  permissions: { id: string; label: string }[]; defaultPermission: string; quickPermissions: string[]; handoffPermissions: string[];
  retainedLink: string; retainedMessage: string; briefInstruction: string; handoffNote: string;
  allowed(account: Account): boolean; canReadDocuments(account: Account): boolean;
  csrf(request: Request): string;
  revokeEndpoint(id: string): string;
  list(request: Request, cursor: string | null): Promise<Page<AgentGrant> | undefined>;
  groups(request: Request): Promise<Group[] | undefined>;
  document(request: Request, id: string): Promise<NamedOption | undefined>;
  documents(request: Request, query: URLSearchParams): Promise<Page<{ id: string; title: string; path: string }> | undefined>;
};
