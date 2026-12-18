import { definePlugin } from '../../sdk/src/sdk.ts';

export default definePlugin({
  migrations: ['./../../../config/postgres/migrations/008_shared_identity.sql'],
});
