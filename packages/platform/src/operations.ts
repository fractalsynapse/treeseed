import type { ApprovedContracts } from './contracts.ts';
import { operationMethod, type ContractMethod } from './method.ts';

export { operationMethod, type ContractMethod } from './method.ts';

export type OperationInput = {
  path: Record<string, unknown>;
  query: Record<string, unknown>;
  header: Record<string, unknown>;
  body?: unknown;
  browserCookie?: string;
  browserOrigin?: string;
  browserRequest?: Request;
  setBrowserSession?: (identifier: string, expiresAt: Date) => void;
};
export type OperationChannel = 'api' | 'mcp';
type Handler<Actor> = (input: OperationInput, principal: Actor | null, channel: OperationChannel) => unknown | Promise<unknown>;
type Problem = 'unavailable' | 'invalid_request' | 'invalid_input';

export type OperationPolicy<Actor> = {
  problem(status: number, code: Problem, message: string): Error;
  authorize?(method: ContractMethod, actor: Actor | null): void;
  verifyRequest?(method: ContractMethod, actor: Actor | null, input: OperationInput): void;
  scope?(method: ContractMethod, actor: Actor | null): Actor | null;
};

export function createOperationRegistry<Actor>(contracts: ApprovedContracts, policy: OperationPolicy<Actor>) {
  const handlers = new Map<string, { method: ContractMethod; handle: Handler<Actor> }>();
  return {
    register(id: string, handle: Handler<Actor>) {
      if (handlers.has(id)) throw new Error(`Operation ${id} is already mounted.`);
      handlers.set(id, { method: operationMethod(contracts, id), handle });
      return () => { handlers.delete(id); };
    },
    entries() { return handlers.entries(); },
    has(id: string) { return handlers.has(id); },
    contracts,
    async invoke(id: string, { readBody, ...input }: OperationInput & { readBody?: () => Promise<unknown> }, principal: Actor | null, channel: OperationChannel) {
      const entry = handlers.get(id);
      if (!entry) throw policy.problem(503, 'unavailable', 'This capability is unavailable.');
      const { method, handle } = entry;
      policy.authorize?.(method, principal);
      for (const { location, validate } of method.parameterChecks) {
        if (!validate(input[location])) throw policy.problem(400, 'invalid_request', `Invalid ${location} parameters.`);
      }
      policy.verifyRequest?.(method, principal, input);
      const body = readBody ? await readBody() : input.body;
      if ((method.requiredBody && body === undefined) ||
        (body !== undefined && method.validateBody && !method.validateBody(body))) {
        throw policy.problem(422, 'invalid_input', 'The submitted values are invalid.');
      }
      const actor = policy.scope ? policy.scope(method, principal) : principal;
      const result = await handle({ ...input, body }, actor, channel);
      if (method.validateResult && !method.validateResult(result)) {
        console.error('An operation returned a result outside its approved contract.', id, method.validateResult.errors);
        throw policy.problem(503, 'unavailable', 'This capability is unavailable.');
      }
      return { status: method.status, result };
    },
  };
}
