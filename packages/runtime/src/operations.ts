import type { SelectedOperation } from '../../sdk/src/sdk.ts';
import type { ApprovedContracts } from '../../sdk/src/contracts.ts';
import { operationMethod, type ContractMethod } from '../../../apps/api/src/method.ts';

export { operationMethod, type ContractMethod } from '../../../apps/api/src/method.ts';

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
export type OperationHandler<Actor> = (input: OperationInput, principal: Actor | null, channel: OperationChannel) => unknown | Promise<unknown>;
export type OperationRegistry<Actor> = ReturnType<typeof createOperationRegistry<Actor>>;
type Problem = 'unavailable' | 'invalid_request' | 'invalid_input';

export type OperationPolicy<Actor> = {
  problem(status: number, code: Problem, message: string): Error;
  authorize?(method: ContractMethod, actor: Actor | null): void;
  verifyRequest?(method: ContractMethod, actor: Actor | null, input: OperationInput): void;
  scope?(method: ContractMethod, actor: Actor | null): Actor | null;
};

export function createOperationRegistry<Actor>(contracts: ApprovedContracts, policy: OperationPolicy<Actor>) {
  const handlers = new Map<string, { method: ContractMethod; handle: OperationHandler<Actor> }>();
  return {
    register(id: string, handle: OperationHandler<Actor>) {
      if (handlers.has(id)) throw new Error(`Operation ${id} is already mounted.`);
      handlers.set(id, { method: operationMethod(contracts, id), handle });
      return () => { handlers.delete(id); };
    },
    applyContributions(contributions: readonly SelectedOperation[]) {
      for (const { id, replace, handle } of contributions) {
        if (handlers.has(id) !== replace) throw new Error(replace
          ? `Operation ${id} has no implementation to replace.`
          : `Operation ${id} is already mounted. Select its replacement in the profile.`);
        handlers.set(id, { method: operationMethod(contracts, id), handle: handle as OperationHandler<Actor> });
      }
      const missing = [...contracts.operations.keys()].filter(id => !handlers.has(id));
      if (missing.length) throw new Error(`Missing required operations: ${missing.join(', ')}.`);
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
