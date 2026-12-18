import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { PublishingDataAccess } from '../../../runtime/src/data-access.ts';
import { currentSnapshotSeries, type CurrentSeriesPolicy } from './current-series.ts';
import { xmlId, type XmlSeries, type XmlSnapshot } from './snapshots.ts';

export function workspaceCurrentXml<Actor>(
  data: Pick<PublishingDataAccess, 'commitIntent' | 'xml'>, pool: Pool, policy: CurrentSeriesPolicy<Actor> & {
    validateSelection(db: PoolClient, actor: Actor, selected?: string[]): Promise<void>;
    idempotencyConflict(message: string): Error;
  },
) {
  const lifecycle = currentSnapshotSeries(pool, data.xml, policy);
  return {
    ...lifecycle,
    async create(actor: Actor, documentIds: string[] | undefined, key: string) {
      const selection = documentIds ? [...documentIds].sort() : undefined;
      const { workspaceId, id: actorId, kind } = policy.address(actor);
      if (kind !== 'human' && kind !== 'agent') throw policy.unavailable();
      const id = await data.commitIntent(pool, { workspaceId, actorId, operationId: 'createCurrentKnowledgeXml',
        targetId: workspaceId, idempotencyKey: key, normalizedInput: selection ?? null }, {
        authorize: db => policy.validateSelection(db, actor, selection),
        async execute(db) {
          const id = xmlId('series');
          await data.xml.insertSeries(db, { id, workspace_id: workspaceId, profile: 'current_edition', audience: 'authenticated',
            scope: selection ? { mode: 'selected_documents', documentIds: selection } : { mode: 'all_authorized' },
            owner_id: actorId, owner_kind: kind });
          return id;
        },
      }, policy.idempotencyConflict);
      return lifecycle.refresh(actor, id);
    },
  };
}

export function publicCurrentXml<Shelf extends string, Context>(
  xml: PublishingDataAccess['xml'], pool: Pool, workspace: string, policy: {
    shelves: readonly Shelf[];
    unavailable(): Error;
    context(db: PoolClient): Promise<Context>;
    generate(db: PoolClient, series: XmlSeries, shelves: Shelf[], context: Context): Promise<XmlSnapshot>;
    visiblePublications(db: PoolClient): Promise<ReadonlySet<string>>;
  },
) {
  return {
    refresh(selection: Shelf[] | undefined) {
      const ordered = policy.shelves.filter(shelf => !selection || selection.includes(shelf));
      const id = 'xml_public_' + createHash('sha256').update(JSON.stringify([workspace, ordered])).digest('hex');
      return xml.xmlTransaction(pool, async db => {
        await xml.insertSeries(db, { id, workspace_id: workspace, profile: 'current_edition', audience: 'public',
          scope: { mode: 'public_shelves', shelves: ordered }, owner_id: null, owner_kind: null });
        const series = await xml.fetchSeries(policy.unavailable, db, workspace, id, true);
        const context = await policy.context(db);
        const row = await policy.generate(db, series, ordered, context);
        return { series, ordered, context, row };
      });
    },
    exact(id: string) {
      return xml.xmlTransaction(pool, async db => {
        const row = await xml.fetchSnapshot(policy.unavailable, db, workspace, id);
        const series = await xml.fetchSeries(policy.unavailable, db, workspace, row.series_id);
        if (series.audience !== 'public' || series.profile !== 'current_edition') throw policy.unavailable();
        const visible = await policy.visiblePublications(db);
        if (row.pins.some(pin => !pin.publicationId || !visible.has(pin.publicationId))) throw policy.unavailable();
        return row;
      });
    },
  };
}
