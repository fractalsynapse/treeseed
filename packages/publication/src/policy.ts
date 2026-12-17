import { definePlugin } from '../../sdk/src/sdk.ts';
import type { Collection } from './collections.ts';
import type { CheckEdition, Edition } from '../../knowledge/src/publishing-editions.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';

export type PublishingPolicy = {
  checkEdition?: CheckEdition;
  checkRelease?(actor: Readonly<Actor>, collection: Readonly<Collection>, manifest: ReadonlyArray<Readonly<Edition>>): void | Promise<void>;
};

declare module 'cordis' {
  interface Context {
    publishingPolicy: PublishingPolicy;
  }
}

export const defaultPublishingPolicy: PublishingPolicy = {};

export default definePlugin({
  provides: ['publishingPolicy'],
  apply(ctx) {
    ctx.provide('publishingPolicy', defaultPublishingPolicy);
  },
});
