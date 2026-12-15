import type { Pool } from 'pg';
import type { publishingStore } from '../publishing.ts';
import type { publishingIdentity } from './identity.ts';

declare module 'cordis' {
  interface Context {
    publishingDatabase: Pool;
    publishingRecords: ReturnType<typeof publishingStore>;
    publishingIdentity: Awaited<ReturnType<typeof publishingIdentity>>;
  }
}

export function publishingOrigin() {
  return new URL(process.env.TREESEED_ORIGIN ?? 'http://127.0.0.1:4322');
}
