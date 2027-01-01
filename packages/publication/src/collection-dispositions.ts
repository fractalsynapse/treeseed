import { randomUUID } from 'node:crypto';
import type { Context } from 'cordis';
import type { PoolClient } from 'pg';
import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { commitIntent } from '../../runtime/src/idempotency.ts';
import { digestJson } from '../../runtime/src/digest.ts';
import { PublishingError, recordId } from '../../runtime/src/record-input.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { PublishingAgentProblem, type PublishingAgent } from '../../access/src/publishing-agent-access.ts';
import { standaloneWorkspaceId as workspace } from '../../workspace/src/working-groups.ts';
import { publicReleasePath } from '../../knowledge/src/publishing-references.ts';
import { ReleaseApprovalProblem } from './collection-approvals.ts';
import { dispositionEditions, dispositionInput, releaseChangeReviewPath } from './collection-disposition-contract.ts';
import type { DispositionReceipt, DispositionStatus, DispositionInput, PublicCollectionCorrections, ReleaseImpact }
  from './collection-disposition-contract.ts';
import type { Collection } from './collections.ts';

type Query = Pick<PoolClient, 'query'>;
type AgentBinding = Pick<PublishingAgent, 'subject' | 'client' | 'name' | 'sponsor'> & { binding: string };
type ChangeRow = {
  id: string; collection_id: string; release_id: string; creator_id: string | null; agent: AgentBinding | null;
  change: DispositionInput; impact: ReleaseImpact; digest: string; successor_digest: string | null;
  expires_at: Date; decision: 'approved' | 'declined' | null; decided_by: string | null; receipt: DispositionReceipt | null;
};

const unavailable = () => new PublishingError(404, 'Release change unavailable.');
const conflict = (message: string) => new PublishingError(409, message);
const stale = () => new ReleaseApprovalProblem('approval_binding_mismatch', 'The release or its impact changed. Review the change again.');
const requiredApproval = () => new ReleaseApprovalProblem('approval_required', 'A publisher must approve this exact release change.');
const owner = (id: string) => 'collection-disposition:' + id;
const agentKey = ({ subject, client, sponsor }: AgentBinding | PublishingAgent) => JSON.stringify([subject, client, sponsor]);

function enrolled(actor: PublishingAgent | null, channel: 'api' | 'mcp') {
  if (channel !== 'mcp' || actor?.kind !== 'agent') throw new PublishingAgentProblem('scope_required', 'An enrolled agent is required.');
  return actor;
}

function collectionDispositions(ctx: Context) {
  const { publishingDatabase: pool, publishingCollections: collections, publishingCollectionProposals: proposals,
    publishingReleaseService: releases } = ctx;

  async function row(db: Query, collection: string, review: string) {
    const { rows: [change] } = await db.query<ChangeRow>(
      'SELECT * FROM publishing_release_dispositions WHERE collection_id=$1 AND id=$2', [recordId(collection), recordId(review)]);
    if (!change) throw unavailable();
    return change;
  }

  async function inspect(db: Query, entry: Collection, release: string) {
    const { rows: [data] } = await db.query<{
      number: number; withdrawn: boolean; head_id: string; head_withdrawn: boolean; other_available: number;
      changes: string[]; superseded: boolean;
    }>(`
      WITH history AS (
        SELECT id,withdrawn_at IS NOT NULL AS withdrawn,
          row_number() OVER (ORDER BY publication_sequence)::integer AS number,
          (count(*) FILTER (WHERE withdrawn_at IS NULL) OVER ())::integer AS available
        FROM publications WHERE workspace_id=$1 AND slug=$2
      ), head AS (
        SELECT id,withdrawn FROM history ORDER BY number DESC LIMIT 1
      )
      SELECT target.number,target.withdrawn,head.id AS head_id,head.withdrawn AS head_withdrawn,
        target.available - CASE WHEN target.withdrawn THEN 0 ELSE 1 END AS other_available,
        ARRAY(SELECT id::text FROM publishing_release_dispositions WHERE collection_id=$4 AND release_id=$3
          AND applied_at IS NOT NULL ORDER BY applied_at,id) AS changes,
        EXISTS(SELECT 1 FROM publishing_release_dispositions WHERE collection_id=$4 AND release_id=$3
          AND successor_id IS NOT NULL) AS superseded
      FROM history target CROSS JOIN head WHERE target.id=$3`, [workspace, entry.slug, recordId(release), entry.id]);
    if (!data) throw unavailable();
    const stored = data.withdrawn ? undefined : await collections.storedRelease(db, release, entry.slug);
    const impact: ReleaseImpact = {
      id: release, number: data.number, path: publicReleasePath(entry.slug, release), title: stored?.title ?? entry.title,
      available: !data.withdrawn, current: data.head_id === release && !data.withdrawn, currentAvailable: !data.head_withdrawn,
      otherAvailable: data.other_available, canSupersede: !data.withdrawn && !data.superseded,
      books: stored ? dispositionEditions(stored.manifest) : [], sharedFiles: stored?.media?.length ?? 0,
    };
    return { impact, basis: { head: data.head_id, headWithdrawn: data.head_withdrawn, changes: data.changes } };
  }

  function requireChange(impact: ReleaseImpact, change: DispositionInput) {
    if (!impact.available) throw conflict('This release has already been withdrawn.');
    if (change.action === 'successor' && !impact.canSupersede) {
      throw conflict('This release already points to a corrected release. Open its successor to make another correction.');
    }
  }

  function bind(id: string, entry: Collection, change: DispositionInput, inspected: Awaited<ReturnType<typeof inspect>>,
    expires: Date, successor: string | null, creator: string | null, agent: AgentBinding | null) {
    return digestJson({ id, collection: entry.id, release: inspected.impact.id, change, ...inspected,
      expires: expires.toISOString(), successor, creator, agent });
  }

  async function stage(db: PoolClient, actor: Actor, entry: Collection, release: string, change: DispositionInput, agent: AgentBinding | null) {
    await releases.lockReleases(db, workspace);
    const inspected = await inspect(db, entry, release);
    requireChange(inspected.impact, change);
    const id = randomUUID();
    const successor = change.action === 'successor'
      ? await collections.stageAgent(db, actor, entry.id, change.proposalRevision, owner(id), id) : undefined;
    const now = await releases.publicationTime(db);
    const expiry = successor?.expiresAt ?? releases.releaseExpiry(now);
    const exact = bind(id, entry, change, inspected, expiry, successor?.digest ?? null, actor.id, agent);
    await db.query(`INSERT INTO publishing_release_dispositions
      (id,collection_id,release_id,creator_id,agent,change,impact,digest,successor_digest,expires_at,requested_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [id, entry.id, release, actor.id, agent, change, inspected.impact, exact, successor?.digest ?? null, expiry, agent ? now : null]);
    return id;
  }

  async function currentSponsor(db: Query, entry: Collection, request: AgentBinding) {
    const registration = ctx.publishingAgentAccess.sponsoredAgents(request.sponsor)
      .some(agent => agent.subject === request.subject && agent.client === request.client);
    if (!registration) throw stale();
    const { binding, sponsor } = await proposals.authorizeAgent(db, entry.id, {
      ...request, kind: 'agent', capabilities: ['agent:access'],
    });
    if (binding !== request.binding) throw stale();
    return sponsor;
  }

  async function currentApprover(db: Query, entry: Collection, change: ChangeRow) {
    if (!change.decided_by) throw requiredApproval();
    const { rows: [actor] } = await db.query<Actor>('SELECT id,email,administrator FROM tree_users WHERE id=$1', [change.decided_by]);
    if (!actor) throw stale();
    try { await collections.collection(actor, entry.id, 'publisher', db); }
    catch (error) {
      if (error instanceof PublishingError) throw stale();
      throw error;
    }
    return actor;
  }

  async function check(db: Query, actor: Actor, entry: Collection, change: ChangeRow) {
    const now = await releases.publicationTime(db);
    if (change.expires_at <= now) throw new ReleaseApprovalProblem('approval_binding_mismatch', 'This review expired. Start a new review.');
    const inspected = await inspect(db, entry, change.release_id);
    requireChange(inspected.impact, change.change);
    if (bind(change.id, entry, change.change, inspected, change.expires_at, change.successor_digest, change.creator_id, change.agent)
        !== change.digest) throw stale();
    if (change.successor_digest) {
      const { preview } = await collections.checkReview(db, actor, entry, owner(change.id), change.id);
      if (preview.digest !== change.successor_digest) throw stale();
    }
  }

  async function status(db: Query, user: Actor, entry: Collection, change: ChangeRow): Promise<DispositionStatus> {
    if (change.receipt) return 'applied';
    if (change.decision === 'declined') return 'declined';
    if (change.expires_at <= await releases.publicationTime(db)) return 'expired';
    try {
      if (change.agent) await currentSponsor(db, entry, change.agent);
      if (change.decision === 'approved') await currentApprover(db, entry, change);
      await check(db, user, entry, change);
    } catch (error) {
      if (error instanceof PublishingError) return 'stale';
      throw error;
    }
    return change.decision ?? (change.agent ? 'pending' : 'staged');
  }

  async function successorPreview(db: Query, entry: Collection, change: ChangeRow) {
    if (!change.successor_digest) return;
    const { preview } = await collections.readReview(db, entry, owner(change.id), change.id);
    if (!preview.snapshot || preview.digest !== change.successor_digest) throw unavailable();
    return { snapshot: preview.snapshot, warnings: preview.warnings ?? [] };
  }

  async function apply(db: PoolClient, actor: Actor, entry: Collection, change: ChangeRow, auditActor: string): Promise<DispositionReceipt> {
    if (change.receipt) return change.receipt;
    await check(db, actor, entry, change);
    const action = change.change.action;
    const successor = change.successor_digest
      ? await collections.publishIn(db, actor, entry.id, change.id, owner(change.id), change.successor_digest, auditActor) : undefined;
    if (action === 'withdraw') {
      await collections.withdrawIn(db, actor, entry.id, change.release_id, change.change.reason, auditActor);
    }
    const receipt = { action, release: change.release_id, available: action !== 'withdraw', ...(successor && { successor }) };
    await db.query(`UPDATE publishing_release_dispositions SET applied_at=clock_timestamp(),successor_id=$2,receipt=$3
      WHERE id=$1`, [change.id, successor?.id ?? null, receipt]);
    return receipt;
  }

  async function agentAccess(db: Query, agent: PublishingAgent, id: string, review: string) {
    const grant = await proposals.authorizeAgent(db, id, agent);
    const change = await row(db, id, review);
    if (!change.agent || agentKey(change.agent) !== agentKey(agent)) throw unavailable();
    if (change.agent.binding !== grant.binding) throw stale();
    return { ...grant, change };
  }

  async function agentStatus(db: Query, actor: PublishingAgent, collection: string, review: string) {
    const { entry, sponsor, change } = await agentAccess(db, actor, collection, review);
    const preview = await successorPreview(db, entry, change);
    return {
      review, digest: change.digest, expiresAt: change.expires_at.toISOString(), path: releaseChangeReviewPath(collection, review),
      status: await status(db, sponsor, entry, change), change: change.change, impact: change.impact,
      ...(preview && { successor: { editions: dispositionEditions(preview.snapshot.manifest),
        artifacts: preview.snapshot.artifacts, warnings: preview.warnings } }),
      ...(change.receipt && { receipt: change.receipt }),
    };
  }

  async function browserAccess(db: Query, actor: Actor, id: string, review: string) {
    const entry = await collections.collection(actor, id, 'publisher', db);
    const change = await row(db, id, review);
    if (!change.agent && !change.receipt && change.creator_id !== actor.id) throw unavailable();
    return { entry, change };
  }

  return {
    async choose(actor: Actor, id: string, release: string) {
      return inTransaction(pool, async db => {
        const entry = await collections.collection(actor, id, 'publisher', db);
        const { impact } = await inspect(db, entry, release);
        return { entry, impact, revision: await proposals.savedRevision(db, entry) };
      });
    },
    stageHuman: (actor: Actor, id: string, release: string, input: unknown) => {
      const change = dispositionInput(input);
      return inTransaction(pool, async db => stage(db, actor, await collections.collection(actor, id, 'publisher', db), release, change, null));
    },
    async browserReview(actor: Actor, id: string, review: string) {
      return inTransaction(pool, async db => {
        const { entry, change } = await browserAccess(db, actor, id, review);
        const published = change.receipt?.successor?.id ?? change.release_id;
        const live = change.receipt?.available && await releases.findPublicRelease(db, workspace, entry.slug, published);
        return { entry, review, change: change.change, impact: change.impact, digest: change.digest, requester: change.agent?.name,
          status: await status(db, actor, entry, change), receipt: change.receipt,
          link: live ? publicReleasePath(entry.slug, published) : undefined,
          preview: change.receipt ? undefined : await successorPreview(db, entry, change) };
      });
    },
    async browserArtifact(actor: Actor, id: string, review: string) {
      return inTransaction(pool, async db => {
        const { entry, change } = await browserAccess(db, actor, id, review);
        if (!change.receipt && change.expires_at <= await releases.publicationTime(db)) throw conflict('This release change expired.');
        const preview = await successorPreview(db, entry, change);
        if (!preview) throw unavailable();
        return { entry, snapshot: preview.snapshot, reviewId: review };
      });
    },
    async confirm(actor: Actor, id: string, review: string, digest: string, choice: string) {
      return inTransaction(pool, async db => {
        await releases.lockReleases(db, workspace);
        const { entry, change } = await browserAccess(db, actor, id, review);
        if (change.digest !== digest) throw stale();
        if (!change.agent) {
          if (choice !== 'confirm' || change.creator_id !== actor.id) throw unavailable();
          return apply(db, actor, entry, change, actor.id);
        }
        if (choice !== 'approve' && choice !== 'decline') throw new PublishingError(422, 'Choose Approve or Decline.');
        const decision = choice === 'approve' ? 'approved' : 'declined';
        if (change.decision === decision && change.decided_by === actor.id) return;
        if (change.decision) throw conflict('A publisher has already decided this request.');
        if (change.expires_at <= await releases.publicationTime(db)) {
          throw new ReleaseApprovalProblem('approval_binding_mismatch', 'This review expired. Start a new review.');
        }
        if (choice === 'approve') {
          await currentSponsor(db, entry, change.agent);
          await check(db, actor, entry, change);
        }
        await db.query(`UPDATE publishing_release_dispositions SET decision=$2,decided_by=$3,decided_at=clock_timestamp()
          WHERE id=$1`, [change.id, decision, actor.id]);
      });
    },
    async activity(actor: Actor, id: string, canPublish: boolean) {
      const entry = await collections.collection(actor, id, canPublish ? 'publisher' : 'reader');
      const { rows } = await pool.query<{
        id: string; release_id: string; action: DispositionInput['action']; applied: boolean; name: string | null;
      }>(`SELECT id,release_id,change->>'action' AS action,applied_at IS NOT NULL AS applied,agent->>'name' AS name
        FROM publishing_release_dispositions WHERE collection_id=$1 AND
          (applied_at IS NOT NULL OR ($2 AND decision IS NULL AND requested_at IS NOT NULL AND expires_at>clock_timestamp()))
        ORDER BY COALESCE(applied_at,requested_at) DESC,id`, [entry.id, canPublish]);
      return rows.map(item => ({ ...item, path: releaseChangeReviewPath(id, item.id) }));
    },
    async publicCorrections(slug: string, release: string): Promise<PublicCollectionCorrections | undefined> {
      const { rows } = await pool.query<{ notice: string | null; applied_at: Date; successor_id: string | null; available: boolean }>(`
        SELECT d.change->>'notice' AS notice,d.applied_at,d.successor_id,(s.id IS NOT NULL AND s.withdrawn_at IS NULL) AS available
        FROM publishing_release_dispositions d JOIN tree_collections c ON c.id=d.collection_id
        LEFT JOIN publications s ON s.id=d.successor_id AND s.workspace_id=$3 AND s.slug=c.slug
        WHERE c.slug=$1 AND d.release_id=$2 AND d.applied_at IS NOT NULL AND d.change->>'action' IN ('erratum','successor')
        ORDER BY d.applied_at DESC,d.id`, [slug, release, workspace]);
      if (!rows.length) return;
      const corrected = rows.find(item => item.successor_id);
      const successor = corrected && { id: corrected.successor_id!, available: corrected.available,
        ...(corrected.available && { path: publicReleasePath(slug, corrected.successor_id!) }) };
      return { errata: rows.flatMap(item => item.notice ? [{ notice: item.notice, publishedAt: item.applied_at.toISOString() }] : []),
        ...(successor && { successor }) };
    },
    inspectAgent: (agent: PublishingAgent, id: string, release: string) =>
      inTransaction(pool, async db => (await inspect(db, (await proposals.authorizeAgent(db, id, agent)).entry, release)).impact),
    async request(agent: PublishingAgent, id: string, release: string, input: unknown, request: string) {
      const change = dispositionInput(input);
      const { review } = await commitIntent(pool, { workspaceId: workspace, actorId: 'disposition-agent:' + agentKey(agent),
        operationId: 'requestReleaseDisposition', targetId: recordId(id), idempotencyKey: recordId(request),
        normalizedInput: { release: recordId(release), change } }, {
        authorize: async db => { await proposals.authorizeAgent(db, id, agent); },
        async execute(db) {
          await releases.lockReleases(db, workspace);
          const { entry, binding, sponsor } = await proposals.authorizeAgent(db, id, agent);
          const { name, subject, client } = agent;
          return { review: await stage(db, sponsor, entry, release, change, { name, subject, client, sponsor: sponsor.id, binding }) };
        },
      }, conflict);
      return inTransaction(pool, db => agentStatus(db, agent, id, review));
    },
    agentStatus: (actor: PublishingAgent, id: string, review: string) =>
      inTransaction(pool, db => agentStatus(db, actor, id, review)),
    async applyAgent(actor: PublishingAgent, id: string, review: string, digest: string) {
      return inTransaction(pool, async db => {
        await releases.lockReleases(db, workspace);
        const { entry, change } = await agentAccess(db, actor, id, review);
        if (change.digest !== digest) throw stale();
        if (change.decision !== 'approved') throw requiredApproval();
        if (change.receipt) return change.receipt;
        const approver = await currentApprover(db, entry, change);
        try { return await apply(db, approver, entry, change, 'disposition-agent:' + agentKey(actor)); }
        catch (error) {
          if (error instanceof PublishingError && error.status === 409 && !(error instanceof ReleaseApprovalProblem)) throw stale();
          throw error;
        }
      });
    },
  };
}

declare module 'cordis' {
  interface Context { publishingReleaseDispositions: ReturnType<typeof collectionDispositions>; }
}

export default definePlugin({
  catalogScoped: true,
  provides: ['publishingReleaseDispositions'],
  inject: ['publishingDatabase', 'publishingCollections', 'publishingCollectionProposals', 'publishingReleaseService', 'publishingAgentAccess'],
  appendedMigrations: ['../../../config/postgres/migrations/028_publishing_release_dispositions.sql'],
  apply(ctx) { ctx.provide('publishingReleaseDispositions', collectionDispositions(ctx)); },
  operations: defineOperations<PublishingAgent>()(ctx => ctx.publishingReleaseDispositions, {
    inspectReleaseImpact: service => ({ path }, actor, channel) =>
      service.inspectAgent(enrolled(actor, channel), String(path.id), String(path.release)),
    requestReleaseDisposition: service => ({ path, body }, actor, channel) => {
      const { change, request } = body as { change: unknown; request: string };
      return service.request(enrolled(actor, channel), String(path.id), String(path.release), change, request);
    },
    getReleaseDispositionStatus: service => ({ path }, actor, channel) =>
      service.agentStatus(enrolled(actor, channel), String(path.id), String(path.review)),
    applyReleaseDisposition: service => ({ path, body }, actor, channel) =>
      service.applyAgent(enrolled(actor, channel), String(path.id), String(path.review), (body as { digest: string }).digest),
  }),
});
