import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { accountOperations, type AccountOperationScope } from './account-workflow.ts';

declare module 'cordis' {
  interface Context { accountOperationScope: AccountOperationScope<never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['accountOperationScope'],
  operations: defineOperations<never>()(ctx => ctx.accountOperationScope, accountOperations<never>()),
});
