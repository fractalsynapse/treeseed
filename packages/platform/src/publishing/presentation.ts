import { readFileSync } from 'node:fs';
import { definePlugin } from '../sdk.ts';
import { editor, page, releaseReader } from './pages.ts';
import type {} from './services.ts';

export type PublishingPresentation = {
  editor: typeof editor;
  page(title: string, body: Parameters<typeof page>[1]): ReturnType<typeof page>;
  releaseReader: typeof releaseReader;
  css: string;
};

export const defaultPublishingPresentation: PublishingPresentation = {
  editor, page, releaseReader,
  css: [
    readFileSync(new URL('../../assets/theme.css', import.meta.url), 'utf8'),
    readFileSync(new URL('../../assets/publishing/style.css', import.meta.url), 'utf8'),
  ].join('\n'),
};

export default definePlugin({
  mount(ctx) {
    ctx.provide('publishingPresentation', defaultPublishingPresentation);
  },
});
