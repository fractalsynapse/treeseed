import { setCookie } from 'hono/cookie';
import { validBrowserCsrf } from '../../../packages/access/src/session-tokens.ts';
import type { TransportPolicy } from '../../../packages/sdk/src/sdk.ts';
import { RequestProblem, type HttpPolicy } from './gateway.ts';

type WorkspaceActor = { kind: string; capabilities: string[]; csrfToken?: string; grants?: unknown };
type ProblemCode = 'unavailable' | 'invalid_request' | 'invalid_input' | 'unauthenticated' | 'not_authorized';
type ParticipantProblem = Error & { status: number; headers?: Record<string, string>; toJSON(): object };

export type WorkspaceTransportOptions<Actor> = {
  origin: URL; issuer: URL; host: string; port: number; prefix: string; mcpPath: string; name: string; version: string;
  sessionCookie: string;
  readBrowserCookie(header: string | null): string | undefined;
  browserOperations: ReadonlySet<string>;
  noStore: readonly string[];
  privateNoStore: readonly string[];
  publicProfilePath: string;
  xmlError: string;
  unavailable(): object;
  problem(status: number, code: ProblemCode, message: string): ParticipantProblem;
  classify(error: unknown): ParticipantProblem | undefined;
  problemBody(error: ParticipantProblem): object;
  httpActor(request: Request, id: string, path: Record<string, string>): Promise<Actor | null>;
  mcpActor(request: Request): Promise<Actor | Response | null>;
};

declare module 'cordis' {
  interface Context { workspaceTransport: WorkspaceTransportOptions<never> }
}

export function defineWorkspaceTransport<Actor>(options: WorkspaceTransportOptions<Actor>): WorkspaceTransportOptions<never> {
  return options as WorkspaceTransportOptions<never>;
}

export function createWorkspaceTransport<Actor extends WorkspaceActor>(options: WorkspaceTransportOptions<Actor>): TransportPolicy<Actor> {
  const { origin, issuer, host, port, problem, classify } = options;
  const discoveryPath = '/.well-known/oauth-protected-resource/mcp';
  const middleware: NonNullable<HttpPolicy<Actor>['middleware']> = [
    { path: options.publicProfilePath, async handle(context, next) {
      await next();
      if (!context.res.headers.has('Cache-Control')) context.header('Cache-Control', 'no-store');
      if (context.req.header('Origin') === issuer.origin) context.header('Access-Control-Allow-Origin', issuer.origin);
      context.header('Vary', 'Origin', { append: true });
    } },
    ...options.noStore.map((path): NonNullable<HttpPolicy<Actor>['middleware']>[number] => ({ path, async handle(context, next) {
      await next();
      if (!context.res.headers.has('Cache-Control')) context.header('Cache-Control', 'no-store');
    } })),
    ...options.privateNoStore.map((path): NonNullable<HttpPolicy<Actor>['middleware']>[number] => ({ path, async handle(context, next) {
      context.header('Cache-Control', 'private, no-store');
      await next();
    } })),
  ];
  return {
    origin, host, port, protectedResource: { path: discoveryPath, issuer },
    operations: {
      problem,
      authorize(method, principal) {
        const policy = method.operation['x-policy'];
        if (['public', 'browser_context'].includes(policy.actor)) return;
        if (!principal) throw problem(401, 'unauthenticated', 'Sign in or use an authorized grant.');
        if (!principal.capabilities.includes(policy.capability) ||
          (principal.kind === 'agent' && policy.actor !== 'human_or_scoped_agent') ||
          ((policy.actor === 'integration') !== (principal.kind === 'integration'))) {
          throw problem(403, 'not_authorized', 'This capability is unavailable to the current participant.');
        }
      },
      verifyRequest(method, principal, input) {
        const policy = method.operation['x-policy'];
        if (principal?.kind === 'human' && policy.actor !== 'browser_context' && policy.effect !== 'read' &&
          method.parameters.some(parameter => parameter.in === 'header' && parameter.name.toLowerCase() === 'x-csrf-token')) {
          const submitted = input.header['X-CSRF-Token'];
          if (!principal.csrfToken || !validBrowserCsrf(principal.csrfToken, typeof submitted === 'string' ? submitted : null)) {
            throw problem(403, 'not_authorized', 'The browser proof is invalid.');
          }
        }
      },
      scope(method, principal) {
        return principal?.grants ? { ...principal, operationCapability: method.operation['x-policy'].capability } : principal;
      },
    },
    http: {
      prefix: options.prefix, notFound: options.unavailable(), xmlError: options.xmlError, middleware,
      problem(error) {
        const issue = error instanceof RequestProblem ? problem(error.status, error.code, error.message) : classify(error);
        if (!issue) return;
        const headers = issue.status === 401 ? { 'WWW-Authenticate': 'Bearer', ...issue.headers } : issue.headers;
        return { status: issue.status, body: options.problemBody(issue), headers };
      },
      async actor(context, id, path) {
        if (options.browserOperations.has(id)) context.header('Cache-Control', 'private, no-store');
        return options.httpActor(context.req.raw, id, path);
      },
      input(context, id, input) {
        input.browserCookie = options.readBrowserCookie(context.req.raw.headers.get('cookie'));
        if (!options.browserOperations.has(id)) return;
        input.browserRequest = context.req.raw;
        input.setBrowserSession = (value, expires) => setCookie(context, options.sessionCookie, value, {
          path: '/', expires, httpOnly: true, sameSite: 'Lax', secure: origin.protocol === 'https:',
        });
      },
    },
    mcp: {
      path: options.mcpPath, origin, name: options.name, version: options.version,
      discover: (principal, capability) => principal?.capabilities.includes(capability) === true,
      problem: error => classify(error)?.toJSON(),
      async actor(request) {
        return await options.mcpActor(request) ?? new Response(null, { status: 401, headers: {
          'WWW-Authenticate': `Bearer resource_metadata="${new URL(discoveryPath, origin).href}"`,
        } });
      },
    },
  };
}
