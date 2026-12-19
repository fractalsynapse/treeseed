import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { participantOperation } from '../../runtime/src/participant-operation.ts';
import type { OperationInput } from '../../runtime/src/operations.ts';

export type SignInSettingsOperations<Principal> = {
  unavailable(): Error;
  read(actor: Principal): unknown;
  save(actor: Principal, input: unknown, key: string): unknown;
  continuation(routeId: string, params: Record<string, string>, cookie: string | undefined,
    csrf: string | null, key: string): unknown;
};

declare module 'cordis' {
  interface Context { signInSettingsPolicy: SignInSettingsOperations<never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['signInSettingsPolicy'],
  operations: defineOperations<never>()(ctx => ctx.signInSettingsPolicy, {
    getSignInSettings: scope => participantOperation(scope.unavailable, (_input, actor) => scope.read(actor)),
    saveSignInSettings: scope => participantOperation(scope.unavailable, ({ body }, actor, key) => scope.save(actor, body, key)),
    createContinuation: scope => ({ body, header, browserCookie }: OperationInput) => {
      const request = body as { routeId: string; params?: Record<string, string> };
      return scope.continuation(request.routeId, request.params ?? {}, browserCookie,
        typeof header['X-CSRF-Token'] === 'string' ? header['X-CSRF-Token'] : null, String(header['Idempotency-Key']));
    },
  }),
});
