import type { PoolClient } from 'pg';
import type { XmlFormat } from './format.ts';
import type { CurrentSeriesPolicy } from './current-series.ts';
import type { WorkspaceTemplatePolicy } from './template-workflow.ts';
import type { Json } from '../../../runtime/src/digest.ts';
import { defineOperations, definePlugin } from '../../../sdk/src/sdk.ts';
import { participantOperation } from '../../../runtime/src/participant-operation.ts';
import type { OperationChannel, OperationInput } from '../../../runtime/src/operations.ts';
import type {} from '../../../runtime/src/database.ts';
import type {} from './historical-plugin.ts';
import type { ArtifactStore } from '../artifacts.ts';
import { downloadSnapshot, seriesMetadata, snapshotMetadata, type XmlGraph, type XmlSeries, type XmlSnapshot } from './snapshots.ts';

type SeriesPage = { items: ReturnType<typeof seriesMetadata>[]; nextCursor: string | null };
export type KnowledgeXmlPolicy<Actor> = {
  workspaceId: string;
  origin: URL;
  base: string;
  version: number;
  product: string;
  unavailable(): Error;
  mayListCurrent(actor: Actor): boolean;
  mayListTemplates(actor: Actor): boolean;
  mayListHistorical(actor: Actor, channel: OperationChannel): boolean;
  authorizeHistoricalChannel(channel: OperationChannel): void;
  authorizePrivateRead(actor: Actor, profile: XmlSeries['profile'], channel: OperationChannel): void;
  format: XmlFormat;
  current: Omit<CurrentSeriesPolicy<Actor>, 'refresh'> & {
    validateSelection(db: PoolClient, actor: Actor, selected?: string[]): Promise<void>;
    idempotencyConflict(message: string): Error;
    graph(db: PoolClient, actor: Actor, series: XmlSeries, at: Date): Promise<XmlGraph>;
  };
  templates: WorkspaceTemplatePolicy<Actor, { title: string; [key: string]: Json }>;
  publicXml: {
    shelves: readonly string[];
    context(db: PoolClient): Promise<{ name: string; publicRecordOrigin: string }>;
    graph(db: PoolClient, shelves: string[], context: { name: string; publicRecordOrigin: string }): Promise<{ graph: XmlGraph; at: Date }>;
    visiblePublications(db: PoolClient): Promise<ReadonlySet<string>>;
    links(origin: URL, shelves: readonly string[], id: string): { stable: string; exact?: string };
  };
};

declare module 'cordis' {
  interface Context { knowledgeXmlPolicy: KnowledgeXmlPolicy<never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['knowledgeXmlPolicy', 'publishingDataAccess', 'publishingDatabase', 'publishingExportStorage', 'historicalKnowledgeBackups', 'publishingWorkflows'],
  operations: defineOperations<never>()(ctx => {
    const policy = ctx.knowledgeXmlPolicy;
    const { publishingDatabase: pool, publishingDataAccess: { xml }, historicalKnowledgeBackups: backup } = ctx;
    const artifacts = ctx.publishingExportStorage.xml;
    const { workspaceId, unavailable, format, base, origin, version } = policy;
    const { publishingWorkflows, publishingDataAccess } = ctx;
    const lifecycle = publishingWorkflows.workspaceCurrentXml(publishingDataAccess, pool, {
      ...policy.current,
      async refresh(db, actor, series, at, authorize) {
        const graph = await policy.current.graph(db, actor, series, at);
        await authorize(graph.pins);
        return xml.storeHead(format, unavailable, db, artifacts, series, graph, at);
      },
    });
    const current = {
      refresh: lifecycle.refresh, exact: lifecycle.exact,
      async create(actor: never, documents: string[] | undefined, key: string) {
        const { series, row } = await lifecycle.create(actor, documents, key);
        return seriesMetadata(version, base, series, row, origin);
      },
      async list(actor: never, cursor?: string) {
        const page = await lifecycle.list(actor, cursor);
        return { items: page.items.map(({ series, row }) => seriesMetadata(version, base, series, row, origin)), nextCursor: page.nextCursor };
      },
      async history(actor: never, id: string, cursor?: string) {
        const page = await lifecycle.history(actor, id, cursor);
        return { items: page.items.map(({ series, row }) => snapshotMetadata(version, base, series, row, origin)), nextCursor: page.nextCursor };
      },
    };
    const templates = publishingWorkflows.workspaceTemplates(pool, artifacts, policy.templates);
    const publicLifecycle = publishingWorkflows.publicCurrentXml(xml, pool, workspaceId, {
      ...policy.publicXml, unavailable,
      async generate(db, series, shelves, profile) {
        const { graph, at } = await policy.publicXml.graph(db, shelves, profile);
        return xml.storeHead(format, unavailable, db, artifacts, series, graph, at);
      },
    });
    const publicXml = {
      exact: publicLifecycle.exact,
      async refresh(shelves?: string[]) {
        const { row, series, ordered, context } = await publicLifecycle.refresh(shelves);
        const origin = new URL(context.publicRecordOrigin);
        return { row, metadata: seriesMetadata(version, base, series, row, origin, policy.publicXml.links(origin, ordered, row.id)) };
      },
    };
    const scope = { ...policy, current, templates, publicXml };
    const seriesById = (id: string) => xml.fetchSeries(unavailable, pool, workspaceId, id);
    const snapshotById = (id: string) => xml.fetchSnapshot(unavailable, pool, workspaceId, id);
    async function privateHead(actor: never, id: string, channel: OperationChannel) {
      const series = await seriesById(id);
      if (series.profile === 'current_edition') return current.refresh(actor, series.id);
      scope.authorizePrivateRead(actor, series.profile, channel);
      const row = series.profile === 'historical_knowledge' ? await backup.head(actor, series) : await templates.privateSeries(actor, series);
      return { series, row };
    }
    async function privateExact(actor: never, id: string, channel: OperationChannel) {
      const row = await snapshotById(id);
      const series = await seriesById(row.series_id);
      if (series.profile === 'current_edition') return current.exact(actor, row.id);
      scope.authorizePrivateRead(actor, series.profile, channel);
      if (series.profile === 'historical_knowledge') await backup.head(actor, series);
      else await templates.privateSeries(actor, series);
      return { series, row };
    }
    return { scope, backup, artifacts, seriesById, snapshotById, privateHead, privateExact };
  }, {
    createCurrentKnowledgeXml: ({ scope }) => participantOperation(scope.unavailable, ({ body, header }, actor) =>
      scope.current.create(actor, (body as { documentIds?: string[] }).documentIds, String(header['Idempotency-Key']))),
    listKnowledgeXmlSeries: ({ scope, backup }) => participantOperation(scope.unavailable, async ({ query }, actor, _key, channel) => {
      const cursor = query.cursor as string | undefined;
      if (query.profile === 'template') return scope.templates.listPrivate(actor, cursor);
      if (query.profile === 'current_edition') return scope.current.list(actor, cursor);
      if (query.profile === 'historical_knowledge') {
        scope.authorizeHistoricalChannel(channel);
        return backup.list(actor, cursor);
      }
      const empty: SeriesPage = { items: [], nextCursor: null };
      const pages = await Promise.all([
        scope.mayListCurrent(actor) ? scope.current.list(actor, cursor) : empty,
        scope.mayListTemplates(actor) ? scope.templates.listPrivate(actor, cursor) : empty,
        scope.mayListHistorical(actor, channel) ? backup.list(actor, cursor) : empty,
      ]);
      const items = pages.flatMap(page => page.items).sort((a, b) => a.seriesId.localeCompare(b.seriesId, 'en'));
      const next = pages.flatMap(page => page.nextCursor ? [page.nextCursor] : []).sort()[0] ?? null;
      return { items: items.slice(0, 25), nextCursor: items.length > 25 ? items[24].seriesId : next };
    }),
    getKnowledgeXmlSeries: ({ scope, privateHead }) => participantOperation(scope.unavailable, async ({ path }, actor, _key, channel) => {
      const { series, row } = await privateHead(actor, String(path.seriesId), channel);
      return seriesMetadata(scope.version, scope.base, series, row, scope.origin);
    }),
    downloadKnowledgeXmlSeries: ({ scope, artifacts, privateHead }) => participantOperation(scope.unavailable, async (input, actor, _key, channel) => {
      const { row } = await privateHead(actor, String(input.path.seriesId), channel);
      if (!row) throw scope.unavailable();
      return download(scope, artifacts, row, input);
    }),
    listKnowledgeXmlSnapshots: ({ scope, backup, seriesById }) => participantOperation(scope.unavailable, async (input, actor, _key, channel) => {
      const series = await seriesById(String(input.path.seriesId));
      const cursor = input.query.cursor as string | undefined;
      if (series.profile === 'historical_knowledge') {
        scope.authorizeHistoricalChannel(channel);
        return backup.history(actor, series, cursor);
      }
      return series.profile === 'current_edition' ? scope.current.history(actor, series.id, cursor) : scope.templates.history(actor, series, cursor);
    }),
    getKnowledgeXmlSnapshot: ({ scope, privateExact }) => participantOperation(scope.unavailable, async ({ path }, actor, _key, channel) => {
      const { series, row } = await privateExact(actor, String(path.snapshotId), channel);
      return snapshotMetadata(scope.version, scope.base, series, row, scope.origin);
    }),
    downloadKnowledgeXmlSnapshot: ({ scope, artifacts, privateExact }) => participantOperation(scope.unavailable, async (input, actor, _key, channel) =>
      download(scope, artifacts, (await privateExact(actor, String(input.path.snapshotId), channel)).row, input)),
    createKnowledgeXmlTemplate: ({ scope }) => participantOperation(scope.unavailable, ({ body, header }, actor) =>
      scope.templates.create(actor, body as Parameters<typeof scope.templates.create>[1], String(header['Idempotency-Key']))),
    getKnowledgeXmlTemplate: ({ scope }) => participantOperation(scope.unavailable, ({ path }, actor) =>
      scope.templates.get(actor, String(path.templateId))),
    reviseKnowledgeXmlTemplate: ({ scope }) => participantOperation(scope.unavailable, ({ path, body, header }, actor) =>
      scope.templates.revise(actor, String(path.templateId), body as Parameters<typeof scope.templates.revise>[2], String(header['Idempotency-Key']))),
    previewKnowledgeXmlTemplatePublication: ({ scope }) => participantOperation(scope.unavailable, ({ path, body, header }, actor) =>
      scope.templates.preview(actor, String(path.templateId), body as Parameters<typeof scope.templates.preview>[2], String(header['Idempotency-Key']))),
    setKnowledgeXmlTemplatePublication: ({ scope }) => participantOperation(scope.unavailable, ({ path, body, header }, actor) =>
      scope.templates.publication(actor, String(path.templateId), body as Parameters<typeof scope.templates.publication>[2], String(header['Idempotency-Key']))),
    previewPublicKnowledgeXml: ({ scope }) => async ({ query }) => (await scope.publicXml.refresh(query.shelves as string[] | undefined)).metadata,
    downloadPublicKnowledgeXml: ({ scope, artifacts }) => async input =>
      download(scope, artifacts, (await scope.publicXml.refresh(input.query.shelves as string[] | undefined)).row, input),
    listPublicKnowledgeXmlTemplates: ({ scope }) => ({ query }) => scope.templates.listPublic(scope.workspaceId, query.cursor as string | undefined),
    downloadPublicKnowledgeXmlTemplate: ({ scope, artifacts }) => async input =>
      download(scope, artifacts, await scope.templates.publicDownload(scope.workspaceId, String(input.path.templateId)), input),
    downloadPublicKnowledgeXmlSnapshot: ({ scope, artifacts, seriesById, snapshotById }) => async input => {
      const id = String(input.path.snapshotId);
      const row = await snapshotById(id);
      const series = await seriesById(row.series_id);
      const file = series.profile === 'template' ? await scope.templates.publicExact(row.workspace_id, id) : await scope.publicXml.exact(id);
      return download(scope, artifacts, file, input);
    },
  }),
});

function download(scope: Pick<KnowledgeXmlPolicy<never>, 'product'>, artifacts: ArtifactStore, row: XmlSnapshot, input: OperationInput) {
  return downloadSnapshot(scope.product, artifacts, row, input.query.attachment === true, input.header['If-None-Match'] as string | undefined);
}
