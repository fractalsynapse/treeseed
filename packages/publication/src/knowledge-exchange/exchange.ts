import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import { PublishingError, recordId } from '../../../runtime/src/record-input.ts';
import { inTransaction } from '../../../runtime/src/postgres.ts';
import type { ContentPointer, TreeDxContentStorage } from '../../../knowledge/src/treedx-content-storage.ts';
import { exchangeChecksum, type ExchangeOffer, type ExchangePin, type ExchangeReceipt, type ExchangeRelease, type KnowledgeGateway } from './gateway.ts';

type Reader = Pick<Pool, 'query'>;
type Publication = {
  id: string; source_collection_id: string; source_release_id: string; offer: ExchangeOffer; locator: ContentPointer;
  receipt: ExchangeReceipt | null; state: 'queued' | 'published' | 'failed' | 'withdrawn';
  withdraw_requested: boolean; lease_id: string;
};
type Connection = { id: string; group_id: string; remote_release: ExchangeRelease };
export type LocalExchangeImport = {
  books: string[];
  collections: { id: string; title: string }[];
  editions: { sourceEditionId: string; localEditionId: string }[];
};
export type KnowledgeExchangePolicy<Actor> = {
  workspaceId: string;
  actorId(actor: Actor): string;
  requireGroup(db: Reader, actor: Actor, group: string, role: 'reader' | 'editor'): Promise<void>;
  authorizePublication(db: Reader, actor: Actor, collectionId: string): Promise<void>;
  source(db: Reader, actor: Actor, collectionId: string, releaseId: string, terms: { summary: string; reuseTerms: string }):
    Promise<{ offer: ExchangeOffer; xml: Buffer }>;
  withdrawSource(actor: Actor, collectionId: string, releaseId: string, enqueue: (db: PoolClient) => Promise<void>): Promise<void>;
  importReviewed(actor: Actor, groupId: string, origin: string, release: ExchangeRelease, xml: Uint8Array, key: string,
    retain: (db: PoolClient, receipt: LocalExchangeImport) => Promise<void>): Promise<void>;
};

const unavailable = () => new PublishingError(404, 'Knowledge connection or publication unavailable.');
const conflict = () => new PublishingError(409, 'The exact Knowledge release differs from the reviewed exchange.');

function pin({ id, listingId }: ExchangeRelease): ExchangePin {
  return { releaseId: id, listingId };
}
function same(offer: ExchangeOffer, xml: Buffer) {
  return offer.descriptor.sha256 === exchangeChecksum(xml) && offer.descriptor.bytes === xml.byteLength;
}

export function knowledgePublicationQueue(storage: TreeDxContentStorage, config: { origin: string; outboundRepository?: string }, workspaceId: string) {
  const scope = [new URL(config.origin).origin, workspaceId];
  return {
    async stage(offer: ExchangeOffer, xml: Buffer) {
      if (!config.outboundRepository) throw new PublishingError(403, 'Configure an outbound Knowledge repository before publishing.');
      if (!same(offer, xml)) throw conflict();
      const { sourceCollectionId, sourceReleaseId } = offer.descriptor;
      const stageKey = JSON.stringify(['marketplace-export', ...scope, sourceCollectionId, sourceReleaseId]);
      const [locator] = await storage.stage(config.outboundRepository, stageKey, [{ path: 'collection.xml', bytes: xml }]);
      if (!locator) throw new PublishingError(503, 'The exact Knowledge export could not be retained.');
      return locator;
    },
    async enqueue(db: Reader, offer: ExchangeOffer, locator: ContentPointer) {
      const { sourceCollectionId, sourceReleaseId } = offer.descriptor;
      const { rows: [saved] } = await db.query<{ id: string }>(`
        INSERT INTO tree_knowledge_publications AS p (id, marketplace_origin, workspace_id, source_collection_id, source_release_id, offer, locator)
        VALUES ($3,$1,$2,$4,$5,$6,$7) ON CONFLICT (marketplace_origin, workspace_id, source_collection_id, source_release_id)
        DO UPDATE SET locator=p.locator WHERE p.offer=excluded.offer AND p.locator=excluded.locator RETURNING id`,
      [...scope, randomUUID(), sourceCollectionId, sourceReleaseId, offer, locator]);
      if (!saved) throw conflict();
      return saved.id;
    },
  };
}

export function knowledgeExchange<Actor>(pool: Pool, remote: KnowledgeGateway,
  policy: KnowledgeExchangePolicy<Actor>, storage: TreeDxContentStorage, config: { origin: string; outboundRepository?: string }) {
  const scope = [new URL(config.origin).origin, policy.workspaceId];
  const scoped = 'marketplace_origin=$1 AND workspace_id=$2';
  const queue = knowledgePublicationQueue(storage, config, policy.workspaceId);

  async function approvePublication(actor: Actor, sourceCollectionId: string, sourceReleaseId: string, summary: string, reuseTerms: string) {
    if (!config.outboundRepository) throw new PublishingError(403, 'Configure an outbound Knowledge repository before publishing.');
    if (summary.length > 2000 || !reuseTerms.trim() || reuseTerms.length > 2000) throw new PublishingError(400, 'Provide the reuse terms for this export.');
    const terms = { summary, reuseTerms };
    const { offer, xml } = await policy.source(pool, actor, sourceCollectionId, sourceReleaseId, terms);
    const locator = await queue.stage(offer, xml);
    return inTransaction(pool, async db => {
      const current = await policy.source(db, actor, sourceCollectionId, sourceReleaseId, terms);
      if (!current.xml.equals(xml) || !isDeepStrictEqual(offer, current.offer)) throw conflict();
      return queue.enqueue(db, offer, locator);
    });
  }

  async function publication(actor: Actor, id: string) {
    const { rows: [row] } = await pool.query<Publication>(
      `SELECT * FROM tree_knowledge_publications WHERE ${scoped} AND id=$3`, [...scope, recordId(id)]);
    if (!row) throw unavailable();
    await policy.authorizePublication(pool, actor, row.source_collection_id);
    return { id: row.id, state: row.state, receipt: row.receipt, withdrawalRequested: row.withdraw_requested };
  }

  async function withdraw(actor: Actor, collectionId: string, releaseId: string) {
    await policy.withdrawSource(actor, collectionId, releaseId, async db => {
      await db.query(`UPDATE tree_knowledge_publications SET withdraw_requested=true, ready_at=now()
        WHERE ${scoped} AND source_collection_id=$3 AND source_release_id=$4 AND state<>'withdrawn'`, [...scope, collectionId, releaseId]);
    });
  }

  async function poll() {
    const lease = randomUUID();
    const { rows: [job] } = await pool.query<Publication>(`WITH next AS (
      SELECT id FROM tree_knowledge_publications WHERE ${scoped} AND ready_at<=now()
        AND (state='queued' OR (withdraw_requested AND state IN ('published', 'failed')))
      ORDER BY ready_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
    ) UPDATE tree_knowledge_publications p SET ready_at=now()+interval '2 minutes', lease_id=$3
    FROM next WHERE p.id=next.id RETURNING p.*`, [...scope, lease]);
    if (!job) return;
    let receipt = job.receipt;
    try {
      receipt ??= await remote.begin(job.offer, job.id);
      if (job.withdraw_requested) {
        await remote.withdraw(receipt, job.id + '-withdraw');
        await finish('withdrawn', { ...receipt, status: 'withdrawn' });
        return;
      }
      if (receipt.status === 'awaiting_artifact') {
        const bytes = await storage.read(job.locator);
        if (!same(job.offer, bytes)) throw conflict();
        receipt = await remote.upload(receipt.id, bytes, job.id + '-artifact');
      } else if (receipt.status === 'verifying') {
        const observed = await remote.status(receipt.id);
        if (observed.id !== receipt.id || observed.releaseId !== receipt.releaseId || observed.listingId !== receipt.listingId) throw conflict();
        receipt = observed;
      }
      await finish(receipt.status === 'published' || receipt.status === 'failed' || receipt.status === 'withdrawn' ? receipt.status : 'queued', receipt);
    } catch (error) {
      await finish(error instanceof PublishingError && error.status === 409 ? 'failed' : job.state, receipt);
    }

    async function finish(state: Publication['state'], result: ExchangeReceipt | null) {
      await pool.query(`UPDATE tree_knowledge_publications SET state=$3,receipt=$4,lease_id=NULL,ready_at=now()+interval '10 seconds'
        WHERE id=$1 AND lease_id=$2`, [job!.id, lease, state, result]);
    }
  }

  async function connection(db: Reader, actor: Actor, connectionId: string, role: 'reader' | 'editor', group?: string) {
    const { rows: [row] } = await db.query<Connection>(`
      SELECT id,group_id,remote_release FROM tree_knowledge_connections
      WHERE ${scoped} AND id=$3 AND ($4::text IS NULL OR group_id=$4)`, [...scope, recordId(connectionId), group ?? null]);
    if (!row) throw unavailable();
    await policy.requireGroup(db, actor, row.group_id, role);
    return row;
  }
  async function discover(actor: Actor, group: string, query: string, cursor?: string) {
    await policy.requireGroup(pool, actor, group, 'reader');
    return remote.search(query, undefined, cursor);
  }
  async function review(actor: Actor, group: string, selected: ExchangePin) {
    await policy.requireGroup(pool, actor, group, 'reader');
    return remote.release(selected);
  }
  async function connect(actor: Actor, group: string, selected: ExchangePin, expectedSha256?: string) {
    await policy.requireGroup(pool, actor, group, 'editor');
    const release = await remote.release(selected);
    if (expectedSha256 !== undefined && release.descriptor.sha256 !== expectedSha256) throw conflict();
    return inTransaction(pool, async db => {
      await policy.requireGroup(db, actor, group, 'editor');
      const { rows: [row] } = await db.query<{ id: string }>(`
        INSERT INTO tree_knowledge_connections AS c (id,marketplace_origin,workspace_id,group_id,remote_release)
        VALUES ($3,$1,$2,$4,$5) ON CONFLICT (marketplace_origin,workspace_id,group_id,(remote_release->>'id'))
        DO UPDATE SET remote_release=c.remote_release WHERE c.remote_release=excluded.remote_release RETURNING id`,
      [...scope, randomUUID(), group, release]);
      if (!row) throw conflict();
      return { id: row.id, release };
    });
  }
  async function check(row: Connection) {
    const release = await remote.release(pin(row.remote_release));
    if (!isDeepStrictEqual(release, row.remote_release)) throw conflict();
    return release;
  }
  async function inspectConnection(row: Connection) {
    try { return { id: row.id, release: await check(row), available: true }; }
    catch (error) {
      if (error instanceof PublishingError && error.status === 404) return { id: row.id, release: row.remote_release, available: false };
      throw error;
    }
  }
  async function inspect(actor: Actor, id: string) {
    return inspectConnection(await connection(pool, actor, id, 'reader'));
  }
  async function listPins(actor: Actor, group: string, after?: string) {
    await policy.requireGroup(pool, actor, group, 'reader');
    const limit = 20;
    const { rows } = await pool.query<Connection>(`
      SELECT id,group_id,remote_release FROM tree_knowledge_connections
      WHERE ${scoped} AND group_id=$3 AND ($4::uuid IS NULL OR id>$4)
      ORDER BY id LIMIT $5`, [...scope, group, after ? recordId(after) : null, limit + 1]);
    return {
      items: rows.slice(0, limit).map(row => ({ id: row.id, release: row.remote_release })),
      ...(rows.length > limit ? { next: rows[limit - 1]!.id } : {}),
    };
  }
  async function openPin(actor: Actor, group: string, id: string) {
    const row = await connection(pool, actor, id, 'reader', group);
    const receipt = await imported(row.id);
    try { return { ...await inspectConnection(row), receipt }; }
    catch (error) {
      if (error instanceof PublishingError && error.status === 503) {
        return { id: row.id, release: row.remote_release, available: null, receipt };
      }
      throw error;
    }
  }
  async function search(actor: Actor, id: string, query: string, cursor?: string) {
    const row = await connection(pool, actor, id, 'reader');
    await check(row);
    return remote.search(query, pin(row.remote_release), cursor);
  }
  async function importCopy(actor: Actor, id: string, expectedSha256: string, group?: string) {
    const row = await connection(pool, actor, id, 'editor', group);
    if (row.remote_release.descriptor.sha256 !== expectedSha256) throw conflict();
    const current = await imported(row.id);
    if (current) return current;
    const release = await check(row);
    const xml = await remote.download(release);
    await check(row);
    try {
      await policy.importReviewed(actor, row.group_id, config.origin, release, xml, row.id, async (db, local) => {
        await policy.requireGroup(db, actor, row.group_id, 'editor');
        const { rowCount } = await db.query(`INSERT INTO tree_knowledge_imports (connection_id,review_actor,local_receipt)
          VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [row.id, policy.actorId(actor), local]);
        if (!rowCount) throw conflict();
      });
    } catch (error) {
      if (!(error instanceof PublishingError && error.status === 409)) throw error;
      const saved = await imported(row.id);
      if (saved) return saved;
      throw error;
    }
    const result = await imported(row.id);
    if (!result) throw new PublishingError(503, 'The marketplace import receipt is unavailable.');
    return result;
  }
  async function imported(connectionId: string) {
    const { rows: [row] } = await pool.query<{ local_receipt: LocalExchangeImport }>(
      'SELECT local_receipt FROM tree_knowledge_imports WHERE connection_id=$1', [connectionId]);
    return row?.local_receipt;
  }

  function watch() {
    let running: Promise<void> | undefined;
    const timer = setInterval(() => {
      running ??= poll().catch(() => {}).finally(() => { running = undefined; });
    }, 1_000);
    timer.unref();
    return async () => { clearInterval(timer); await running; };
  }

  return { approvePublication, publication, withdraw, discover, review, connect, inspect, listPins, openPin, search, importCopy, poll, watch };
}
