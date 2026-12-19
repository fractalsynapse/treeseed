import type { OperationChannel, OperationHandler, OperationInput } from './operations.ts';

export function participantOperation<Actor>(
  unavailable: () => Error, handle: (input: OperationInput, actor: Actor, key: string, channel: OperationChannel) => unknown,
): OperationHandler<Actor> {
  return (input, actor, channel) => {
    if (!actor) throw unavailable();
    return handle(input, actor, String(input.header['Idempotency-Key'] ?? ''), channel);
  };
}
