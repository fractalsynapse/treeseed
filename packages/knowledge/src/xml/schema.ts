import { definePlugin } from '../../../sdk/src/sdk.ts';

export default definePlugin({
  migrations: ['./../../../../config/postgres/migrations/010_shared_xml.sql'],
});
