import type { Principal } from '../../access/src/principal.ts';
import { validCsrf } from '../../access/src/browser-sessions.ts';
import type { ApprovedContracts } from '../../contracts/src/approved.ts';
import { OperationProblem } from './problem.ts';
import { createOperationRegistry } from '../../platform/src/operations.ts';

export type { OperationChannel, OperationInput } from '../../platform/src/operations.ts';

export function createOperations(contracts: ApprovedContracts) {
  return createOperationRegistry<Principal>(contracts, {
    problem: (status, code, message) => new OperationProblem(status, code, message),
    authorize(method, principal) {
      const policy = method.operation['x-policy'];
      if (!['public', 'browser_context'].includes(policy.actor)) {
        if (!principal) throw new OperationProblem(401, 'unauthenticated', 'Sign in or use an authorized grant.');
        if (!principal.capabilities.includes(policy.capability) ||
          (principal.kind === 'agent' && policy.actor !== 'human_or_scoped_agent') ||
          ((policy.actor === 'integration') !== (principal.kind === 'integration'))) {
          throw new OperationProblem(403, 'not_authorized', 'This capability is unavailable to the current participant.');
        }
      }
    },
    verifyRequest(method, principal, input) {
      const policy = method.operation['x-policy'];
      if (principal?.kind === 'human' && policy.actor !== 'browser_context' && policy.effect !== 'read' &&
        method.parameters.some((parameter) => parameter.in === 'header' && parameter.name.toLowerCase() === 'x-csrf-token')) {
        const csrf = input.header['X-CSRF-Token'];
        if (!principal.csrfToken || !validCsrf(principal.csrfToken, typeof csrf === 'string' ? csrf : null)) {
          throw new OperationProblem(403, 'not_authorized', 'The browser proof is invalid.');
        }
      }
    },
    scope(method, principal) {
      return principal?.grants ? { ...principal, operationCapability: method.operation['x-policy'].capability } : principal;
    },
  });
}

export type Operations = ReturnType<typeof createOperations>;
