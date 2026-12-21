import { Hono, type Context as HttpContext, type MiddlewareHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ContractMethod } from './method.ts';
import type { OperationInput, OperationRegistry } from '../../../packages/runtime/src/operations.ts';

export type { OperationRegistry } from '../../../packages/runtime/src/operations.ts';
export type WireProblem = { status: number; body: object; headers?: Record<string, string> };

export class RequestProblem extends Error {
  constructor(status: number, code: 'invalid_request' | 'invalid_input', message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
  readonly status: number;
  readonly code: 'invalid_request' | 'invalid_input';
}

async function readJson(request: Request): Promise<unknown> {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestProblem(400, 'invalid_request', 'The request content type must be application/json.');
  }
  try { return await request.json(); }
  catch { throw new RequestProblem(400, 'invalid_request', 'The request body must be JSON.'); }
}

async function readPng(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'image/png') {
    throw new RequestProblem(415, 'invalid_request', 'Choose a PNG image.');
  }
  const reader = request.body?.getReader();
  if (!reader) throw new RequestProblem(422, 'invalid_input', 'Choose a PNG image.');
  let length = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.byteLength;
      if (length > 1_048_576) {
        void reader.cancel().catch(() => {});
        throw new RequestProblem(413, 'invalid_input', 'Choose a PNG up to 1 MiB.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

const decimal = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
type Input = OperationInput & { readBody?: () => Promise<unknown> };

function decode(request: Request, path: Record<string, string>, method: ContractMethod, xmlError: string): Input {
  const parameters = new URL(request.url).searchParams;
  const query = Object.fromEntries(Array.from(new Set(parameters.keys()), (name) => {
    const values = parameters.getAll(name);
    const kind = method.queryTypes.get(name);
    const input = values.length > 1 || kind === 'array' ? values : values[0];
    if (kind === 'boolean' && (input === 'true' || input === 'false')) return [name, input === 'true'];
    const numeric = (kind === 'integer' || kind === 'number') && typeof input === 'string' && decimal.test(input);
    return [name, numeric ? Number(input) : input];
  }));
  const header: Record<string, string | number> = {};
  for (const parameter of method.parameters) {
    if (parameter.in !== 'header') continue;
    const value = request.headers.get(parameter.name);
    if (value === null) continue;
    const kind = method.headerTypes.get(parameter.name);
    header[parameter.name] = (kind === 'integer' || kind === 'number') && decimal.test(value) ? Number(value) : value;
  }

  const xmlBody = () => {
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/xml') {
      throw new RequestProblem(400, 'invalid_request', xmlError);
    }
    return request.body ?? undefined;
  };
  const readBody = method.xmlBody ? async () => xmlBody() : method.pngBody ? () => readPng(request)
    : request.body && method.validateBody ? () => readJson(request) : undefined;
  return { path, query, header, readBody, browserOrigin: request.headers.get('origin') ?? undefined };
}

export type HttpPolicy<Actor> = {
  prefix?: string;
  middleware?: readonly { path: string; handle: MiddlewareHandler }[];
  actor?(context: HttpContext, id: string, path: Record<string, string>): Promise<Actor | null>;
  input?(context: HttpContext, id: string, input: Input): void;
  problem(error: Error): WireProblem | undefined;
  operationPath?(method: ContractMethod): string;
  notFound: object;
  xmlError?: string;
};

export type ApiGateway = <Actor>(operations: OperationRegistry<Actor>, policy: HttpPolicy<Actor>) =>
  (request: Request) => Response | Promise<Response>;

declare module 'cordis' {
  interface Context {
    treeseedApiGateway: ApiGateway;
  }
}

export function createHttpGateway<Actor>(operations: OperationRegistry<Actor>, policy: HttpPolicy<Actor>) {
  const app = new Hono().basePath(policy.prefix ?? '/');
  for (const { path, handle } of policy.middleware ?? []) app.use(path, handle);
  app.notFound(context => context.json(policy.notFound, 404));
  app.onError((error, context) => {
    const problem = policy.problem(error);
    if (problem) return context.json(problem.body, problem.status as ContentfulStatusCode, problem.headers);
    console.error('The HTTP operation failed.', error);
    return context.json({ code: 'unavailable', message: 'This capability is unavailable.' }, 503);
  });
  const mounted = new Set<string>();
  for (const [id, { method }] of operations.entries()) {
    const path = policy.operationPath?.(method) ?? method.path;
    const key = `${method.method} ${path.replace(/\{[^}]+\}/g, '{}')}`;
    if (mounted.has(key)) throw new Error(`HTTP operation ${id} collides with another route at ${key}.`);
    mounted.add(key);
    app.on(method.method, path.replace(/\{([^}]+)\}/g, ':$1'), async context => {
      const path: Record<string, string> = context.req.param();
      const principal = await policy.actor?.(context, id, path) ?? null;
      const input = decode(context.req.raw, path, method, policy.xmlError ?? 'Choose an XML file.');
      policy.input?.(context, id, input);
      const { result, status } = await operations.invoke(id, input, principal, 'api');
      if (result instanceof Response) {
        for (const [name, value] of Object.entries(method.responseHeaders)) result.headers.set(name, value);
        return result;
      }
      if (status === 204) return context.body(null, 204, method.responseHeaders);
      return context.json(result, status as ContentfulStatusCode, method.responseHeaders);
    });
  }
  return app;
}
