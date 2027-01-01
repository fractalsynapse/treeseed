import { randomUUID } from 'node:crypto';
import type { Context } from 'cordis';
import type { PoolClient } from 'pg';
import { definePlugin } from '../../sdk/src/sdk.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { commitIntent } from '../../runtime/src/idempotency.ts';
import { digestJson } from '../../runtime/src/digest.ts';
import { PublishingError, recordId } from '../../runtime/src/record-input.ts';
import type { Actor } from '../../access/src/publishing-identity.ts';
import { PublishingAgentProblem, type PublishingAgent } from '../../access/src/publishing-agent-access.ts';
import { standaloneWorkspaceId as workspace } from '../../workspace/src/working-groups.ts';
import { publicReleasePath } from '../../knowledge/src/publishing-references.ts';
import { collectionReleaseXml, releaseArtifact, verifyReleaseMedia } from './collection-public-projection.ts';
import { releaseReviewPath, type ReleaseApprovalStatus, type ReleaseReceipt } from './collection-release-contract.ts';
import type { Collection } from './collections.ts';
import type {} from './collection-proposals.ts';

type Query = Pick<PoolClient, 'query'>;
type Approval = {
  preview_id: string; collection_id: string; agent_subject: string; agent_client: string; agent_name: string; sponsor_id: string;
  grant_binding: string; digest: string; requested_at: Date | null; decision: 'approved' | 'declined' | null; decided_by: string | null;
};

const unavailable = () => new PublishingError(404, 'Release review unavailable.');
const blocked = (message: string) => new PublishingError(409, message);
const owner = (agent: Pick<PublishingAgent, 'subject' | 'client' | 'sponsor'>) =>
  'release-agent:' + JSON.stringify([agent.subject, agent.client, agent.sponsor]);
const bindingConflict = () => new PublishingError(409, 'The approved preview changed. Stage a fresh preview and request approval again.');
export class ReleaseApprovalProblem extends PublishingError {
  readonly code: 'approval_required' | 'approval_binding_mismatch';

  constructor(code: ReleaseApprovalProblem['code'], message: string) {
    super(code === 'approval_required' ? 403 : 409, message);
    this.code = code;
  }
}

function collectionApprovals(ctx: Context) {
  const { publishingDatabase: pool, publishingCollections: collections, publishingCollectionProposals: proposals,
    publishingReleaseService: releases } = ctx;

  async function row(db: Query, collection: string, preview: string) {
    const { rows: [result] } = await db.query<Approval>(`SELECT * FROM publishing_release_approvals
      WHERE collection_id=$1 AND preview_id=$2`, [recordId(collection), recordId(preview)]);
    return result;
  }

  function identity(record: Approval): PublishingAgent {
    return { subject: record.agent_subject, client: record.agent_client, sponsor: record.sponsor_id,
      name: record.agent_name, kind: 'agent', capabilities: ['agent:access'] };
  }

  async function authorize(db: Query, agent: PublishingAgent, id: string, preview: string) {
    const { entry, sponsor, binding } = await proposals.authorizeAgent(db, id, agent);
    const approval = await row(db, id, preview);
    if (!approval || owner(identity(approval)) !== owner(agent)) throw unavailable();
    if (approval.grant_binding !== binding) throw bindingConflict();
    return { entry, sponsor, approval };
  }

  async function sponsor(db: Query, record: Approval) {
    const agent = identity(record);
    const enrolled = ctx.get('publishingAgentAccess')?.sponsoredAgents(agent.sponsor)
      .some(item => item.subject === agent.subject && item.client === agent.client);
    if (!enrolled) throw unavailable();
    const access = await proposals.authorizeAgent(db, record.collection_id, agent);
    if (access.binding !== record.grant_binding) throw bindingConflict();
    return access.sponsor;
  }

  async function approver(db: Query, record: Approval) {
    if (!record.decided_by) throw new ReleaseApprovalProblem('approval_required', 'A publisher must approve this exact preview.');
    const { rows: [actor] } = await db.query<Actor>('SELECT id,email,administrator FROM tree_users WHERE id=$1', [record.decided_by]);
    if (!actor) throw bindingConflict();
    try { await collections.collection(actor, record.collection_id, 'publisher', db); }
    catch (error) {
      if (error instanceof PublishingError) throw bindingConflict();
      throw error;
    }
    return actor;
  }

  async function receipt(db: Query, entry: Collection, preview: string): Promise<ReleaseReceipt | undefined> {
    const published = await releases.reviewRelease(db, workspace, preview);
    if (published.state === 'unpublished') return;
    return { id: published.row.id, slug: entry.slug, path: publicReleasePath(entry.slug, published.row.id) };
  }

  async function status(db: Query, entry: Collection, actor: Actor, preview: string, who: string,
    review: Awaited<ReturnType<typeof collections.readReview>>, approval?: Approval): Promise<ReleaseApprovalStatus> {
    if (await receipt(db, entry, preview)) return 'published';
    if (review.expired) return 'expired';
    if (approval?.decision === 'declined') return 'declined';
    try {
      if (approval) await sponsor(db, approval);
      if (approval?.decision === 'approved') await approver(db, approval);
      await collections.checkReview(db, actor, entry, who, preview);
    } catch (error) {
      if (error instanceof PublishingError) return 'stale';
      throw error;
    }
    return approval?.decision ?? (approval?.requested_at ? 'pending' : 'staged');
  }

  async function agentStatus(db: Query, agent: PublishingAgent, id: string, preview: string) {
    const { entry, sponsor: user, approval } = await authorize(db, agent, id, preview);
    const review = await collections.readReview(db, entry, owner(agent), preview);
    const snapshot = review.preview.snapshot;
    if (!snapshot) throw unavailable();
    const release = await receipt(db, entry, preview);
    return { preview, digest: approval.digest, path: releaseReviewPath(id, preview), title: snapshot.title,
      expiresAt: review.expires_at.toISOString(), status: await status(db, entry, user, preview, owner(agent), review, approval),
      editions: snapshot.manifest.map(({ id, title, number }) => ({ id, title, number })), artifacts: snapshot.artifacts,
      warnings: review.preview.warnings ?? [], ...(release && { release }) };
  }

  async function browserAccess(db: Query, actor: Actor, id: string, preview: string) {
    const entry = await collections.collection(actor, id, 'publisher', db);
    const approval = await row(db, id, preview);
    if (approval && !approval.requested_at) throw unavailable();
    const who = approval ? owner(identity(approval)) : actor.id;
    const review = await collections.readReview(db, entry, who, preview);
    const snapshot = review.preview.snapshot;
    if (!snapshot) throw blocked('Open a new preview to see the edition exactly as it will appear to readers.');
    return { entry, approval, who, review, snapshot };
  }

  return {
    async browserReview(actor: Actor, id: string, preview: string) {
      return inTransaction(pool, async db => {
        const { entry, approval, who, review, snapshot } = await browserAccess(db, actor, id, preview);
        return { entry, snapshot, digest: review.preview.digest, warnings: review.preview.warnings ?? [], requester: approval?.agent_name,
          reviewId: preview, status: await status(db, entry, actor, preview, who, review, approval),
          release: await receipt(db, entry, preview) };
      });
    },
    async browserArtifact(actor: Actor, id: string, preview: string) {
      return inTransaction(pool, async db => {
        const { entry, review, snapshot } = await browserAccess(db, actor, id, preview);
        if (review.expired && !await receipt(db, entry, preview)) throw blocked('This release review expired.');
        return { entry, snapshot, reviewId: preview };
      });
    },
    async pending(actor: Actor, id: string) {
      await collections.collection(actor, id, 'publisher');
      const { rows } = await pool.query<{ preview_id: string; agent_name: string; requested_at: Date }>(`
        SELECT a.preview_id,a.agent_name,a.requested_at FROM publishing_release_approvals a
        JOIN publication_previews p ON p.id=a.preview_id WHERE a.collection_id=$1
        AND a.decision IS NULL AND a.requested_at IS NOT NULL AND p.expires_at>now()
        ORDER BY a.requested_at DESC,a.preview_id LIMIT 25`, [id]);
      return rows.map(row => ({ path: releaseReviewPath(id, row.preview_id), name: row.agent_name }));
    },
    async decide(actor: Actor, id: string, preview: string, digest: string, choice: string) {
      await inTransaction(pool, async db => {
        await releases.lockReleases(db, workspace);
        const entry = await collections.collection(actor, id, 'publisher', db);
        const approval = await row(db, id, preview);
        if (!approval?.requested_at) throw unavailable();
        if (choice !== 'approve' && choice !== 'decline') throw new PublishingError(422, 'Choose Approve or Decline.');
        const decision = choice === 'approve' ? 'approved' : 'declined';
        if (approval.digest !== digest) throw bindingConflict();
        if (approval.decision === decision && approval.decided_by === actor.id) return;
        if (approval.decision) throw blocked('A publisher has already decided this request.');
        if (choice === 'approve') await sponsor(db, approval);
        const review = choice === 'approve'
          ? await collections.checkReview(db, actor, entry, owner(identity(approval)), preview)
          : await collections.readReview(db, entry, owner(identity(approval)), preview);
        if (review.expired || review.preview.digest !== digest) throw bindingConflict();
        await db.query(`UPDATE publishing_release_approvals SET decision=$2,decided_by=$3,decided_at=now()
          WHERE preview_id=$1`, [preview, decision, actor.id]);
      });
    },
    async stage(agent: PublishingAgent, id: string, revision: number, request: string) {
      const who = owner(agent);
      const result = await commitIntent(pool, { workspaceId: workspace, actorId: who, operationId: 'stageReleasePreview',
        targetId: recordId(id), idempotencyKey: recordId(request), normalizedInput: { revision } }, {
        authorize: async db => { await proposals.authorizeAgent(db, id, agent); },
        async execute(db) {
          const { sponsor, binding } = await proposals.authorizeAgent(db, id, agent);
          const preview = randomUUID();
          const staged = await collections.stageAgent(db, sponsor, id, revision, who, preview);
          await db.query(`INSERT INTO publishing_release_approvals
            (preview_id,collection_id,agent_subject,agent_client,agent_name,sponsor_id,grant_binding,digest)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [preview, id, agent.subject, agent.client, agent.name, agent.sponsor, binding, staged.digest]);
          return { preview };
        },
      }, blocked);
      return inTransaction(pool, db => agentStatus(db, agent, id, result.preview));
    },
    async request(agent: PublishingAgent, id: string, preview: string, digest: string) {
      await inTransaction(pool, async db => {
        await releases.lockReleases(db, workspace);
        const { entry, sponsor: user, approval } = await authorize(db, agent, id, preview);
        if (digest !== approval.digest) throw bindingConflict();
        if (approval.requested_at) return;
        const review = await collections.checkReview(db, user, entry, owner(agent), preview);
        if (review.preview.digest !== digest) throw bindingConflict();
        await db.query('UPDATE publishing_release_approvals SET requested_at=now() WHERE preview_id=$1', [preview]);
      });
      return inTransaction(pool, db => agentStatus(db, agent, id, preview));
    },
    status: (agent: PublishingAgent, id: string, preview: string) => inTransaction(pool, db => agentStatus(db, agent, id, preview)),
    async publish(agent: PublishingAgent, id: string, preview: string, digest: string) {
      return inTransaction(pool, async db => {
        await releases.lockReleases(db, workspace);
        const { approval, entry } = await authorize(db, agent, id, preview);
        if (approval.digest !== digest) throw new ReleaseApprovalProblem('approval_binding_mismatch', bindingConflict().message);
        if (approval.decision !== 'approved') throw new ReleaseApprovalProblem('approval_required', 'A publisher must approve this exact preview.');
        const published = await receipt(db, entry, preview);
        if (published) return published;
        try {
          const actor = await approver(db, approval);
          return await collections.publishIn(db, actor, id, preview, owner(agent), digest, owner(agent));
        } catch (error) {
          if (error instanceof PublishingError && error.status === 409) {
            throw new ReleaseApprovalProblem('approval_binding_mismatch', error.message);
          }
          throw error;
        }
      });
    },
    async verify(agent: PublishingAgent, id: string, preview: string) {
      return inTransaction(pool, async db => {
        const { entry } = await authorize(db, agent, id, preview);
        const result = await receipt(db, entry, preview);
        if (!result) throw unavailable();
        const release = await collections.storedRelease(db, result.id, result.slug);
        if (!release.artifacts) throw unavailable();
        const [md, xml] = release.artifacts;
        if (!md || !xml || digestJson(md) !== digestJson(releaseArtifact(md.name, md.path, md.mime, release.markdown)) ||
            digestJson(xml) !== digestJson(releaseArtifact(xml.name, xml.path, xml.mime, collectionReleaseXml(release).xml))) {
          throw blocked('The published download could not be verified.');
        }
        const evidence = ctx.get('publishingEvidence');
        for (const file of release.media ?? []) {
          if (!evidence) throw unavailable();
          await verifyReleaseMedia(evidence, file, db);
        }
        const latest = await releases.findPublicRelease(db, workspace, entry.slug);
        return { release: result, artifacts: release.artifacts, current: latest?.id === result.id };
      });
    },
  };
}

declare module 'cordis' { interface Context { publishingCollectionApprovals: ReturnType<typeof collectionApprovals>; } }

export default definePlugin({
  catalogScoped: true,
  provides: ['publishingCollectionApprovals'],
  inject: ['publishingDatabase', 'publishingCollections', 'publishingCollectionProposals', 'publishingReleaseService', 'publishingAgentAccess'],
  appendedMigrations: ['../../../config/postgres/migrations/027_publishing_release_approvals.sql'],
  apply(ctx) { ctx.provide('publishingCollectionApprovals', collectionApprovals(ctx)); },
});
