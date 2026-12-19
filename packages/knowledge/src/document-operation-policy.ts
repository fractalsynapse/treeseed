import type { OperationChannel, OperationInput } from '../../runtime/src/operations.ts';

export type DocumentOperationPolicy<Actor> = {
  unavailable(): Error;
  list(actor: Actor, query: OperationInput['query']): unknown;
  create(actor: Actor, input: unknown, key: string): unknown;
  read(actor: Actor, id: string, version?: string): unknown;
  revise(actor: Actor, id: string, input: unknown, key: string): unknown;
  editions(actor: Actor, id: string, limit: number, cursor?: string): unknown;
  compare(actor: Actor, id: string, version: string, base?: string): unknown;
  exact(actor: Actor, id: string, version: string, channel: OperationChannel): unknown;
};
