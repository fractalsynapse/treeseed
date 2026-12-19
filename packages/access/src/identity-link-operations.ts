import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import type { OperationInput } from '../../runtime/src/operations.ts';

export type IdentityLinkPolicy<Actor> = {
  unavailable(): Error;
  begin(actor: Actor, provider: string, key: string, recoveryId?: string): unknown;
  recoveryCases(actor: Actor, query: OperationInput['query']): unknown;
  recoveryCase(actor: Actor, id: string): unknown;
  resolveRecovery(actor: Actor, id: string, input: unknown, key: string): unknown;
  unlink(actor: Actor, id: string, key: string): unknown;
};

declare module 'cordis' {
  interface Context { identityLinkPolicy: IdentityLinkPolicy<never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['identityLinkPolicy'],
  operations: defineOperations<never>()(ctx => ctx.identityLinkPolicy, {
    beginIdentityLink: scope => participantOperation(scope.unavailable, ({ body, header }, actor) =>
      scope.begin(actor, (body as { provider: string }).provider, String(header['Idempotency-Key']))),
    beginIdentityRecoveryProof: scope => participantOperation(scope.unavailable, ({ body, header, path }, actor) =>
      scope.begin(actor, (body as { provider: string }).provider, String(header['Idempotency-Key']), String(path.recoveryId))),
    listIdentityRecoveryCases: scope => participantOperation(scope.unavailable, ({ query }, actor) => scope.recoveryCases(actor, query)),
    getIdentityRecoveryCase: scope => participantOperation(scope.unavailable, ({ path }, actor) =>
      scope.recoveryCase(actor, String(path.recoveryId))),
    recordIdentityRecoveryDisposition: scope => participantOperation(scope.unavailable, ({ path, body, header }, actor) =>
      scope.resolveRecovery(actor, String(path.recoveryId), body, String(header['Idempotency-Key']))),
    unlinkIdentity: scope => participantOperation(scope.unavailable, ({ path, header }, actor) =>
      scope.unlink(actor, String(path.identityId), String(header['Idempotency-Key']))),
  }),
});
