import type { Pool, PoolClient } from 'pg';
import { xmlTransaction, fetchSeries, fetchSnapshot, listSeries, listSnapshots, type XmlPin, type XmlSeries, type XmlSnapshot } from './snapshots.ts';

type Address = { workspaceId: string; id: string; kind: string };
type SeriesStore = Pick<{
  xmlTransaction: typeof xmlTransaction;
  fetchSeries: typeof fetchSeries;
  fetchSnapshot: typeof fetchSnapshot;
  listSeries: typeof listSeries;
  listSnapshots: typeof listSnapshots;
}, 'xmlTransaction' | 'fetchSeries' | 'fetchSnapshot' | 'listSeries' | 'listSnapshots'>;

export type CurrentSeriesPolicy<Actor> = {
  address(actor: Actor): Address;
  now(): Date;
  unavailable(): Error;
  isUnavailable(error: unknown): boolean;
  owner(kind: 'human' | 'agent', id: string): Promise<Actor | null>;
  authorizePins(db: PoolClient, actor: Actor, pins: XmlPin[], at: Date): Promise<void>;
  refresh(db: PoolClient, producer: Actor, series: XmlSeries, at: Date,
    authorize: (pins: XmlPin[]) => Promise<void>): Promise<XmlSnapshot>;
};

/** Shared lifecycle for a private, owner-scoped current-edition XML series. */
export function currentSnapshotSeries<Actor>(pool: Pool, store: SeriesStore, policy: CurrentSeriesPolicy<Actor>) {
  const { unavailable, address } = policy;
  async function authorize(db: PoolClient, actor: Actor, series: XmlSeries, pins: XmlPin[], at: Date) {
    if (series.audience !== 'authenticated' || series.profile !== 'current_edition' || !series.owner_kind || !series.owner_id) throw unavailable();
    const origin = address(actor);
    const producer = origin.id === series.owner_id && origin.kind === series.owner_kind ? actor : await policy.owner(series.owner_kind, series.owner_id);
    if (!producer) throw unavailable();
    await policy.authorizePins(db, producer, pins, at);
    if (producer !== actor) await policy.authorizePins(db, actor, pins, at);
    return producer;
  }

  async function visible(db: PoolClient, actor: Actor, series: XmlSeries, row: XmlSnapshot) {
    try { await authorize(db, actor, series, row.pins, policy.now()); }
    catch (error) { if (policy.isUnavailable(error)) return null; throw error; }
    return { series, row };
  }

  function refresh(actor: Actor, id: string) {
    return store.xmlTransaction(pool, async db => {
      const at = policy.now();
      const series = await store.fetchSeries(unavailable, db, address(actor).workspaceId, id, true);
      const producer = await authorize(db, actor, series, [], at);
      const row = await policy.refresh(db, producer, series, at, async pins => {
        if (producer !== actor) await policy.authorizePins(db, actor, pins, at);
      });
      return { series, row };
    });
  }

  function exact(actor: Actor, id: string) {
    return store.xmlTransaction(pool, async db => {
      const { workspaceId } = address(actor);
      const row = await store.fetchSnapshot(unavailable, db, workspaceId, id);
      const series = await store.fetchSeries(unavailable, db, workspaceId, row.series_id);
      await authorize(db, actor, series, row.pins, policy.now());
      return { series, row };
    });
  }

  function list(actor: Actor, cursor?: string) {
    return store.xmlTransaction(pool, async db => {
      const { workspaceId } = address(actor);
      const rows = await store.listSeries(db, workspaceId, 'current_edition', 'authenticated', cursor ?? '', 26);
      const page = await Promise.all(rows.slice(0, 25).map(async series => {
        if (!series.head_id) return null;
        return visible(db, actor, series, await store.fetchSnapshot(unavailable, db, workspaceId, series.head_id));
      }));
      return { items: page.filter(item => item !== null), nextCursor: rows.length > 25 ? rows[24]!.id : null };
    });
  }

  function history(actor: Actor, id: string, cursor?: string) {
    return store.xmlTransaction(pool, async db => {
      const { workspaceId } = address(actor);
      const series = await store.fetchSeries(unavailable, db, workspaceId, id);
      await authorize(db, actor, series, [], policy.now());
      const after = cursor ? await store.fetchSnapshot(unavailable, db, workspaceId, cursor) : null;
      if (after && after.series_id !== id) throw unavailable();
      const rows = await store.listSnapshots(db, workspaceId, id, cursor, 26);
      const page = await Promise.all(rows.slice(0, 25).map(row => visible(db, actor, series, row)));
      return { items: page.filter(item => item !== null), nextCursor: rows.length > 25 ? rows[24]!.id : null };
    });
  }

  return { refresh, exact, list, history };
}
