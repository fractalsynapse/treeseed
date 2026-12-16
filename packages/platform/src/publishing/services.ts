import type { Pool } from 'pg';
import type { publishingStore, PublishingPolicy } from '../publishing.ts';
import type { publishingIdentity } from './identity.ts';
import type { PublishingPresentation } from './presentation.ts';

declare module 'cordis' {
  interface Context {
    publishingDatabase: Pool;
    publishingPolicy: PublishingPolicy;
    publishingPresentation: PublishingPresentation;
    publishingRecords: ReturnType<typeof publishingStore>;
    publishingIdentity: (origin: URL) => ReturnType<typeof publishingIdentity>;
  }
}
