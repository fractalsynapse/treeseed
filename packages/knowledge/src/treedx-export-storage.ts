import { artifactMaintenance } from './treedx-artifact-backfill.ts';
import { defineCommands, definePlugin } from '../../sdk/src/sdk.ts';
import { localArtifacts } from './artifacts.ts';
import { historicalFiles } from './xml/archive-files.ts';
import { treeDxArtifacts } from './treedx-artifacts.ts';
import { treeDxBindingSchema, treeDxBindingValue } from './treedx-binding.ts';
import type {} from '../../runtime/src/database.ts';
import type {} from './treedx-content-storage.ts';
import type {} from './export-storage.ts';

const binding = treeDxBindingSchema('repository');

export default definePlugin({
  provides: ['publishingExportStorage'],
  inject: ['publishingDatabase', 'treeDxContentStorage'],
  commands: defineCommands((ctx, config) => artifactMaintenance(ctx.publishingDatabase, ctx.treeDxContentStorage,
    treeDxBindingValue('repository', config), process.env.TREESEED_EXPORT_DIRECTORY ?? '.treeseed/exports'), {
    'treedx backfill-artifacts': command => command,
  }),
  migrations: ['./../../../config/postgres/migrations/016_treedx_artifact_content.sql'],
  configSchema: {
    ...binding,
    properties: { ...binding.properties, legacyFallback: { type: 'boolean' } },
  },
  async apply(ctx, value) {
    const repository = treeDxBindingValue('repository', value);
    const { legacyFallback } = value as { legacyFallback?: boolean };
    const directory = process.env.TREESEED_EXPORT_DIRECTORY ?? '.treeseed/exports';
    const make = (namespace: 'md' | 'xml' | 'blob') =>
      treeDxArtifacts(ctx.publishingDatabase, ctx.treeDxContentStorage, repository, namespace,
        legacyFallback ? localArtifacts(directory, namespace) : undefined);
    const markdown = make('md');
    const xml = make('xml');
    const blobs = make('blob');
    const archive = await historicalFiles(directory, {
      markdown, xml, blobs,
      async collect(retained, olderThan) {
        const { rows } = await ctx.publishingDatabase.query<{ id: string }>(
          "SELECT id FROM tree_content_artifacts WHERE namespace='blob' AND recorded_at<$1", [olderThan]);
        for (const { id } of rows) if (!retained.has(id)) await blobs.remove(id);
      },
    });
    ctx.provide('publishingExportStorage', { markdown, xml, archive });
  },
});
