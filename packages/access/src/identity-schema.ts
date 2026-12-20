import { definePlugin } from '../../sdk/src/sdk.ts';

export default definePlugin({
  migrations: ['./../../../config/postgres/migrations/008_shared_identity.sql',
    './../../../config/postgres/migrations/011_invitation_account_deliveries.sql'],
});
