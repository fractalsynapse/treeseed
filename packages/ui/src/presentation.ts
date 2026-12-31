import { readFileSync } from 'node:fs';
import { definePlugin } from '../../sdk/src/sdk.ts';
import { editor, page, releaseReader } from './pages.ts';

export type PublishingPresentation = {
  editor: typeof editor;
  page(title: string, body: Parameters<typeof page>[1]): ReturnType<typeof page>;
  releaseReader: typeof releaseReader;
  css: string;
};

declare module 'cordis' {
  interface Context {
    publishingPresentation: PublishingPresentation;
  }
}

export const defaultPublishingPresentation: PublishingPresentation = {
  editor, page, releaseReader,
  css: [
    readFileSync(new URL('./theme.css', import.meta.url), 'utf8'),
    readFileSync(new URL('./publishing.css', import.meta.url), 'utf8'),
    readFileSync(new URL('./publishing-drafts.css', import.meta.url), 'utf8'),
    readFileSync(new URL('./publishing-evidence.css', import.meta.url), 'utf8'),
    readFileSync(new URL('./publishing-editorial.css', import.meta.url), 'utf8'),
    readFileSync(new URL('./publishing-proposals.css', import.meta.url), 'utf8'),
  ].join('\n'),
};

export default definePlugin({
  provides: ['publishingPresentation'],
  apply(ctx) {
    ctx.provide('publishingPresentation', defaultPublishingPresentation);
  },
});
