import { defineOperations, definePlugin } from '../../../sdk/src/sdk.ts';
import type {} from '../../../publication/src/publishing-workflows.ts';
import type {} from '../../../runtime/src/database.ts';
import type {} from '../export-storage.ts';
import type { HistoricalKnowledgeBackups, HistoricalKnowledgePolicy } from './historical-workflow.ts';

declare module 'cordis' {
  interface Context {
    historicalKnowledgePolicy: HistoricalKnowledgePolicy<never> & { workspaceId: string };
    historicalKnowledgeBackups: HistoricalKnowledgeBackups<never>;
  }
}

export default definePlugin({
  catalogScoped: true,
  provides: ['historicalKnowledgeBackups'],
  inject: ['historicalKnowledgePolicy', 'publishingWorkflows', 'publishingDataAccess', 'publishingDatabase', 'publishingExportStorage'],
  apply(ctx) {
    const policy = ctx.historicalKnowledgePolicy;
    const backups = ctx.publishingWorkflows.historicalWorkspaceBackups<never>(
      ctx.publishingDataAccess, ctx.publishingDatabase, policy.workspaceId, ctx.publishingExportStorage.archive, policy);
    ctx.provide('historicalKnowledgeBackups', backups);
    ctx.effect(backups.watch);
  },
  operations: defineOperations<never>()(ctx => ({
    backup: ctx.historicalKnowledgeBackups, unavailable: ctx.historicalKnowledgePolicy.unavailable,
  }), {
    startKnowledgeXmlBackup: ({ backup, unavailable }) => ({ header }, actor, channel) => {
      if (!actor || channel !== 'api') throw unavailable();
      return backup.start(actor, String(header['Idempotency-Key']));
    },
    getKnowledgeXmlBackup: ({ backup, unavailable }) => ({ path }, actor, channel) => {
      if (!actor || channel !== 'api') throw unavailable();
      return backup.status(actor, String(path.backupId));
    },
  }),
});
