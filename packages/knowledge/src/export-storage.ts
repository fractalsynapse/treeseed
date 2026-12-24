import { mkdir } from 'node:fs/promises';
import { definePlugin } from '../../sdk/src/sdk.ts';
import { localArtifacts, type ArtifactStore } from './artifacts.ts';
import { historicalFiles, type HistoricalFiles } from './xml/archive-files.ts';

export interface ExportStorage {
  markdown: ArtifactStore;
  xml: ArtifactStore;
  archive: HistoricalFiles;
}

declare module 'cordis' {
  interface Context {
    publishingExportStorage: ExportStorage;
  }
}

export default definePlugin({
  provides: ['publishingExportStorage'],
  defaultProvider: true,
  async apply(ctx) {
    const directory = process.env.TREESEED_EXPORT_DIRECTORY ?? '.treeseed/exports';
    await mkdir(directory, { recursive: true });
    ctx.provide('publishingExportStorage', {
      markdown: localArtifacts(directory),
      xml: localArtifacts(directory, 'xml'),
      archive: await historicalFiles(directory),
    });
  },
});
