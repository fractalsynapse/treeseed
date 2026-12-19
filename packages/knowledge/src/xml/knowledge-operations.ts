import { defineOperations, definePlugin } from '../../../sdk/src/sdk.ts';
import { participantOperation } from '../../../runtime/src/participant-operation.ts';
import type { OperationChannel, OperationInput } from '../../../runtime/src/operations.ts';
import type {} from '../../../runtime/src/database.ts';
import type {} from './historical-plugin.ts';
import type { ArtifactStore } from '../artifacts.ts';
import { downloadSnapshot, seriesMetadata, snapshotMetadata, type XmlSeries, type XmlSnapshot } from './snapshots.ts';

type SeriesPage = { items: ReturnType<typeof seriesMetadata>[]; nextCursor: string | null };
type SnapshotResult = { series: XmlSeries; row: XmlSnapshot };
type SnapshotPage = { items: ReturnType<typeof snapshotMetadata>[]; nextCursor: string | null };
type Create = (selection: unknown) => Promise<{ row: XmlSnapshot; metadata: ReturnType<typeof seriesMetadata> }>;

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
  current: {
    create(actor: Actor, documents: string[] | undefined, key: string): unknown;
    list(actor: Actor, cursor?: string): Promise<SeriesPage>;
    history(actor: Actor, id: string, cursor?: string): Promise<SnapshotPage>;
    refresh(actor: Actor, id: string): Promise<SnapshotResult>;
    exact(actor: Actor, id: string): Promise<SnapshotResult>;
  };
  templates: {
    create(actor: Actor, input: unknown, key: string): unknown;
    get(actor: Actor, id: string): unknown;
    revise(actor: Actor, id: string, input: unknown, key: string): unknown;
    preview(actor: Actor, id: string, input: unknown, key: string): unknown;
    publication(actor: Actor, id: string, input: unknown, key: string): unknown;
    privateSeries(actor: Actor, series: XmlSeries): Promise<XmlSnapshot | null>;
    listPrivate(actor: Actor, cursor?: string): Promise<SeriesPage>;
    history(actor: Actor, series: XmlSeries, cursor?: string): Promise<SnapshotPage>;
    listPublic(workspace: string, cursor?: string): unknown;
    publicDownload(workspace: string, id: string): Promise<XmlSnapshot>;
    publicExact(workspace: string, id: string): Promise<XmlSnapshot>;
  };
  publicXml: { refresh: Create; exact(id: string): Promise<XmlSnapshot> };
};

declare module 'cordis' {
  interface Context { knowledgeXmlPolicy: KnowledgeXmlPolicy<never>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['knowledgeXmlPolicy', 'publishingDataAccess', 'publishingDatabase', 'publishingExportStorage', 'historicalKnowledgeBackups'],
  operations: defineOperations<never>()(ctx => {
    const scope = ctx.knowledgeXmlPolicy;
    const { publishingDatabase: pool, publishingDataAccess: { xml }, historicalKnowledgeBackups: backup } = ctx;
    const artifacts = ctx.publishingExportStorage.xml;
    const { workspaceId, current, templates, unavailable } = scope;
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
      scope.templates.create(actor, body, String(header['Idempotency-Key']))),
    getKnowledgeXmlTemplate: ({ scope }) => participantOperation(scope.unavailable, ({ path }, actor) =>
      scope.templates.get(actor, String(path.templateId))),
    reviseKnowledgeXmlTemplate: ({ scope }) => participantOperation(scope.unavailable, ({ path, body, header }, actor) =>
      scope.templates.revise(actor, String(path.templateId), body, String(header['Idempotency-Key']))),
    previewKnowledgeXmlTemplatePublication: ({ scope }) => participantOperation(scope.unavailable, ({ path, body, header }, actor) =>
      scope.templates.preview(actor, String(path.templateId), body, String(header['Idempotency-Key']))),
    setKnowledgeXmlTemplatePublication: ({ scope }) => participantOperation(scope.unavailable, ({ path, body, header }, actor) =>
      scope.templates.publication(actor, String(path.templateId), body, String(header['Idempotency-Key']))),
    previewPublicKnowledgeXml: ({ scope }) => async ({ query }) => (await scope.publicXml.refresh(query.shelves)).metadata,
    downloadPublicKnowledgeXml: ({ scope, artifacts }) => async input =>
      download(scope, artifacts, (await scope.publicXml.refresh(input.query.shelves)).row, input),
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
