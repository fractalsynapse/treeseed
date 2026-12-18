import { definePlugin } from '../../sdk/src/sdk.ts';

export default definePlugin({
  migrations: ['./../../../config/postgres/migrations/007_shared_workspace.sql'],
});
