import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Context } from 'cordis';
import { defineOperations, definePlugin } from '../../sdk/src/sdk.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { PublishingError, recordId } from '../../runtime/src/record-input.ts';
import { standaloneWorkspaceId } from '../../workspace/src/working-groups.ts';
import type {} from '../../runtime/src/data-access.ts';
import type {} from './installed-identity.ts';
import type {} from '../../knowledge/src/publishing-editions.ts';
import { agentGrantRecords, assertGrantRevocable } from './agent-grants.ts';
import { createServiceIdentity } from './service-identity.ts';

const workspaceId = standaloneWorkspaceId;
const capability = 'knowledge:read' as const;
const requestLifetime = 7 * 24 * 60 * 60 * 1000;
export const agentAccessHours = [1, 24, 168] as const;

type AgentRegistration = { subject: string; client: string; name: string; sponsor: string };
export type PublishingAgent = AgentRegistration & { kind: 'agent'; capabilities: readonly ['agent:access'] };
type ScopeInput = { capability: typeof capability; target: string; purpose: string; maxUses?: 1 };
type Decision =
  | { action: 'approve'; record: string; revision: number; hours: number }
  | { action: 'deny'; record: string; revision: number }
  | { action: 'revoke'; record: string; revision: number; reason: string };
type RequestRow = {
  id: string; group_id: string; sponsor_id: string; agent_id: string; agent_client: string; agent_name: string;
  edition_id: string; purpose: string; one_use: boolean; requested_at: Date; revision: number;
  decision: 'approved' | 'denied' | null; grant_id: string | null; expires_at: Date | null;
  revoked_at: Date | null; grant_revision: number | null; revoke_reason: string | null; used: boolean;
  title: string; edition_number: number; book_id: string;
};
type Query = Pick<PoolClient, 'query'>;
type DecisionStatus = 'awaiting_sponsor' | 'approved' | 'denied' | 'expired' | 'revoked' | 'exhausted';
type Problem = 'grant_revoked' | 'grant_expired' | 'grant_exhausted' | 'scope_required';

export class PublishingAgentProblem extends PublishingError {
  readonly code: Problem;
  constructor(code: Problem, message: string) {
    super(403, message);
    this.code = code;
  }
}

export const agentPeoplePath = (group: string, request?: string) =>
  `/work/groups/${group}?tab=people${request ? `&request=${request}` : ''}`;

function registrations(config: string | undefined) {
  if (!config) return new Map<string, AgentRegistration>();
  const parsed: unknown = JSON.parse(config);
  const invalid = () => new Error('Set TREESEED_MCP_AGENTS to a list of unique subject, client, name and sponsor entries.');
  if (!Array.isArray(parsed)) throw invalid();
  const agents = new Map<string, AgentRegistration>();
  for (const row of parsed) {
    if (!row || typeof row !== 'object' || !['subject', 'client', 'name', 'sponsor'].every(field =>
      typeof row[field] === 'string' && row[field].trim() === row[field] && row[field].length > 0 && row[field].length <= 240)) throw invalid();
    if (agents.has(row.subject) || row.subject === row.sponsor) throw invalid();
    agents.set(row.subject, { subject: row.subject, client: row.client, name: row.name, sponsor: row.sponsor });
  }
  return agents;
}

const status = (row: RequestRow, now: Date): DecisionStatus => {
  if (row.decision === 'denied') return 'denied';
  if (row.revoked_at) return 'revoked';
  if (row.expires_at && row.expires_at <= now) return 'expired';
  if (row.used) return 'exhausted';
  if (row.decision === 'approved') return 'approved';
  return now.getTime() - row.requested_at.getTime() >= requestLifetime ? 'expired' : 'awaiting_sponsor';
};

const scopeRequired = () => new PublishingAgentProblem('scope_required', 'This exact edition needs an approved grant.');
const unavailable = () => new PublishingError(404, 'This agent access record is unavailable.');
const conflict = (message: string) => new PublishingError(409, message);
const grantsLost = () => new PublishingAgentProblem('grant_revoked', 'This grant is no longer active.');
const effectiveGrant = (row: RequestRow) => ({
  grantId: row.grant_id!, capability, target: row.edition_id, expiresAt: row.expires_at!.toISOString(),
  remainingUses: row.one_use ? (row.used ? 0 : 1) : null,
});

const projection = `SELECT r.*, g.expires_at, g.revoked_at, g.revision AS grant_revision, g.revoke_reason,
    u.grant_id IS NOT NULL AS used, coalesce(e.content->>'title', b.title) AS title, e.number AS edition_number, b.id AS book_id
  FROM publishing_agent_scope_requests r LEFT JOIN agent_grants g ON g.id = r.grant_id
  LEFT JOIN publishing_agent_read_receipts u ON u.grant_id = r.grant_id
  JOIN document_editions e ON e.id=r.edition_id JOIN documents b ON b.id=e.document_id`;

function publishingAgentAccess(ctx: Context, agents: Map<string, AgentRegistration>) {
  const pool = ctx.publishingDatabase;
  const { issuer, backchannel } = ctx.installedIdentityPolicy;
  const verifier = createServiceIdentity(issuer, backchannel);
  const { commitIntent } = ctx.publishingDataAccess;

  async function activeSponsor(db: Query, sponsor: string, group: string, lock = false) {
    const { rows: [user] } = await db.query<{ administrator: boolean }>(`SELECT administrator FROM tree_users WHERE id=$1${lock ? ' FOR SHARE' : ''}`, [sponsor]);
    if (!user) return false;
    const { rowCount } = user.administrator
      ? await db.query('SELECT id FROM tree_groups WHERE id=$1 AND workspace_id=$2', [group, workspaceId])
      : await db.query(`SELECT m.user_id FROM tree_members m JOIN tree_groups g ON g.id=m.group_id
          WHERE m.user_id=$1 AND m.group_id=$2 AND g.workspace_id=$3${lock ? ' FOR SHARE OF m' : ''}`, [sponsor, group, workspaceId]);
    return Boolean(rowCount);
  }

  async function exactExists(db: Query, group: string, edition: string) {
    const { rowCount } = await db.query(`SELECT e.id FROM document_editions e JOIN documents b ON b.id=e.document_id
      WHERE e.id=$1 AND b.team_id=$2 AND b.workspace_id=$3 AND b.document_type='book'`, [edition, group, workspaceId]);
    return Boolean(rowCount);
  }

  const enrolled = (row: RequestRow) => {
    const registration = agents.get(row.agent_id);
    return registration?.client === row.agent_client && registration.sponsor === row.sponsor_id;
  };

  async function agentRequest(agent: PublishingAgent, id: string) {
    const { rows: [row] } = await pool.query<RequestRow>(
      projection + ' WHERE r.agent_id=$1 AND r.agent_client=$2 AND r.sponsor_id=$3 AND r.id=$4',
      [agent.subject, agent.client, agent.sponsor, recordId(id)]);
    if (!row) throw unavailable();
    const disposition = status(row, new Date());
    const permitted = await activeSponsor(pool, row.sponsor_id, row.group_id);
    const state = permitted || disposition === 'denied' || disposition === 'expired' ? disposition : 'revoked';
    return { requestId: row.id, status: state, continuation: agentPeoplePath(row.group_id, row.id),
      ...(row.grant_id && (state === 'approved' || state === 'exhausted') && { grant: effectiveGrant(row) }) };
  }

  async function requireEditionGrant(db: Query, agent: PublishingAgent, group: string, edition: string, grantId: string) {
    if (!await activeSponsor(db, agent.sponsor, group, true)) throw grantsLost();
    const grant = await agentGrantRecords.lock(db, { id: agent.sponsor, workspaceId }, grantId);
    if (!grant || grant.agent_id !== agent.subject || grant.team_id !== group ||
      !grant.scopes.includes(capability) || !grant.target_ids.includes(edition)) throw scopeRequired();
    const { rows: [request] } = await db.query<{ one_use: boolean }>(
      'SELECT one_use FROM publishing_agent_scope_requests WHERE grant_id=$1 AND agent_client=$2', [grantId, agent.client]);
    if (!request) throw scopeRequired();
    if (grant.revoked_at) throw grantsLost();
    if (grant.expires_at <= new Date()) throw new PublishingAgentProblem('grant_expired', 'This grant has expired.');
    return request;
  }

  return {
    sponsoredAgents(sponsor: string) {
      return [...agents.values()].filter(agent => agent.sponsor === sponsor)
        .sort((first, second) => first.name.localeCompare(second.name));
    },

    async identify(request: Request): Promise<PublishingAgent | null> {
      if (!agents.size) return null;
      const proof = await verifier.serviceToken(request.headers.get('Authorization'), 'treeseed-mcp');
      const registration = proof && agents.get(proof.subject);
      return registration && proof.client === registration.client
        ? { ...registration, kind: 'agent', capabilities: ['agent:access'] } : null;
    },

    async grants(agent: PublishingAgent, group: string) {
      recordId(group);
      if (!await activeSponsor(pool, agent.sponsor, group)) return { agent: agent.name, group, grants: [] };
      const { rows } = await pool.query<RequestRow>(projection + ` WHERE r.agent_id=$1 AND r.agent_client=$2
        AND r.sponsor_id=$3 AND r.group_id=$4 AND g.revoked_at IS NULL AND g.expires_at>now()
        AND u.grant_id IS NULL ORDER BY g.expires_at, r.id`, [agent.subject, agent.client, agent.sponsor, group]);
      return { agent: agent.name, group, grants: rows.map(effectiveGrant) };
    },

    async request(agent: PublishingAgent, group: string, input: ScopeInput, key: string) {
      const purpose = input.purpose.trim();
      if (!purpose) throw new PublishingError(422, 'Explain why you need this edition.');
      const { id } = await commitIntent(pool, {
        workspaceId, actorId: `mcp:${agent.subject}`, operationId: 'requestAgentScope', targetId: group, idempotencyKey: key,
        normalizedInput: { ...input, purpose, sponsor: agent.sponsor, client: agent.client },
      }, {
        async authorize(db) {
          if (!await activeSponsor(db, agent.sponsor, group, true)) throw unavailable();
          if (!await exactExists(db, group, input.target)) throw unavailable();
        },
        async execute(db) {
          const id = randomUUID();
          await db.query(`INSERT INTO publishing_agent_scope_requests
            (id,group_id,sponsor_id,agent_id,agent_client,agent_name,edition_id,purpose,one_use)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [id, group, agent.sponsor, agent.subject, agent.client, agent.name, input.target, purpose, input.maxUses === 1]);
          return { id };
        },
      }, conflict);
      return agentRequest(agent, id);
    },

    requestStatus: agentRequest,

    async searchableEditions(agent: PublishingAgent, group?: string) {
      if (group) recordId(group);
      return inTransaction(pool, async db => {
        const { rows } = await db.query<{ group: string; name: string; edition: string; grantId: string }>(`
          SELECT DISTINCT ON (r.group_id,r.edition_id)
            r.group_id AS "group", t.name, r.edition_id AS edition, g.id AS "grantId"
          FROM publishing_agent_scope_requests r
          JOIN agent_grants g ON g.id=r.grant_id AND g.team_id=r.group_id::text
          JOIN tree_groups t ON t.id=r.group_id AND t.workspace_id=$1
          JOIN tree_users u ON u.id=r.sponsor_id
          WHERE r.agent_id=$2 AND g.agent_id=$2 AND r.agent_client=$3 AND r.sponsor_id=$4 AND g.sponsor_id=$4
            AND g.workspace_id=$1 AND g.revoked_at IS NULL AND g.expires_at>now() AND NOT r.one_use
            AND 'knowledge:read'=ANY(g.scopes) AND r.edition_id=ANY(g.target_ids)
            AND ($5::uuid IS NULL OR r.group_id=$5)
            AND (u.administrator OR EXISTS (SELECT 1 FROM tree_members m WHERE m.group_id=t.id AND m.user_id=u.id))
          ORDER BY r.group_id,r.edition_id,g.expires_at DESC,r.grant_id`,
        [workspaceId, agent.subject, agent.client, agent.sponsor, group ?? null]);
        const groups = Map.groupBy(rows, row => row.group);
        const editions = await Promise.all([...groups].map(async ([groupId, grants]) => {
          const grantByEdition = new Map(grants.map(row => [row.edition, row]));
          return (await ctx.publishingBooks.pinnedEditions(db, groupId, grants.map(row => row.edition)))
            .map(edition => ({ ...edition, group: grantByEdition.get(edition.id)!.name, groupId, grantId: grantByEdition.get(edition.id)!.grantId }));
        }));
        return editions.flat();
      });
    },

    async edition(agent: PublishingAgent, group: string, edition: string, grantId: string, key: string) {
      return inTransaction(pool, async db => {
        const request = await requireEditionGrant(db, agent, group, edition, grantId);
        if (request.one_use) {
          const { rows: [receipt] } = await db.query<{ request_key: string }>(
            'SELECT request_key FROM publishing_agent_read_receipts WHERE grant_id=$1', [grantId]);
          if (receipt && receipt.request_key !== key) throw new PublishingAgentProblem('grant_exhausted', 'This one-time grant has already been used.');
          if (!receipt) await db.query('INSERT INTO publishing_agent_read_receipts (grant_id,request_key) VALUES ($1,$2)', [grantId, key]);
        }
        const [exact] = await ctx.publishingBooks.pinnedEditions(db, group, [edition]);
        if (!exact) throw unavailable();
        return exact;
      });
    },

    async reusableEdition(db: Query, agent: PublishingAgent, group: string, edition: string, grantId: string) {
      const request = await requireEditionGrant(db, agent, group, edition, grantId);
      if (request.one_use) throw scopeRequired();
      const [exact] = await ctx.publishingBooks.pinnedEditions(db, group, [edition]);
      if (!exact) throw unavailable();
      return exact;
    },

    async people(sponsor: string, group: string) {
      const { rows } = await pool.query<RequestRow>(projection + ` WHERE r.group_id=$1 AND r.sponsor_id=$2
        ORDER BY (r.decision IS NULL) DESC, r.requested_at DESC, r.id`, [group, sponsor]);
      return rows.map(row => ({ ...row, status: enrolled(row) || row.decision === 'denied' ? status(row, new Date()) : 'revoked' as const }));
    },

    decide(sponsor: string, group: string, input: Decision, key: string) {
      return commitIntent(pool, {
        workspaceId, actorId: sponsor, operationId: 'changePublishingAgentAccess', targetId: input.record, idempotencyKey: key,
        normalizedInput: { ...input, group },
      }, {
        async authorize(db) {
          if (!await activeSponsor(db, sponsor, group, true)) throw unavailable();
        },
        async execute(db) {
          const time = new Date();
          if (input.action === 'revoke') {
            const grant = await agentGrantRecords.lock(db, { id: sponsor, workspaceId }, input.record);
            const { rowCount } = await db.query(
              'SELECT 1 FROM publishing_agent_scope_requests WHERE grant_id=$1 AND group_id=$2 AND sponsor_id=$3', [input.record, group, sponsor]);
            if (!grant || grant.team_id !== group || !rowCount) throw unavailable();
            assertGrantRevocable(grant, input.revision, time, conflict);
            await agentGrantRecords.revoke(db, { id: sponsor, workspaceId }, grant.id, time, input.reason);
            return { status: 'revoked' };
          }
          const { rows: [row] } = await db.query<RequestRow>(
            projection + ' WHERE r.id=$1 AND r.group_id=$2 AND r.sponsor_id=$3 FOR UPDATE OF r',
            [recordId(input.record), group, sponsor]);
          if (!row) throw unavailable();
          if (row.revision !== input.revision || status(row, time) !== 'awaiting_sponsor') {
            throw conflict('This request changed or expired. Reopen People to see the latest decision.');
          }
          let grantId: string | null = null;
          if (input.action === 'approve') {
            if (!enrolled(row) || !await exactExists(db, group, row.edition_id)) throw unavailable();
            const grant = await agentGrantRecords.issue(db, { id: sponsor, workspaceId }, {
              agentId: row.agent_id, scopes: [capability], teamId: group, targetIds: [row.edition_id],
              expiresAt: new Date(time.getTime() + input.hours * 60 * 60 * 1000),
            });
            grantId = grant.id;
          }
          const decision = input.action === 'approve' ? 'approved' : 'denied';
          await db.query('UPDATE publishing_agent_scope_requests SET decision=$2, decided_at=$3, grant_id=$4, revision=revision+1 WHERE id=$1',
            [row.id, decision, time, grantId]);
          return { status: decision };
        },
      }, conflict);
    },
  };
}

declare module 'cordis' {
  interface Context { publishingAgentAccess: ReturnType<typeof publishingAgentAccess>; }
}

export default definePlugin({
  catalogScoped: true,
  inject: ['publishingDatabase', 'publishingDataAccess', 'installedIdentityPolicy', 'publishingBooks'],
  provides: ['publishingAgentAccess'],
  appendedMigrations: ['../../../config/postgres/migrations/019_publishing_agent_access.sql'],
  operations: defineOperations<PublishingAgent>()(ctx => ctx.publishingAgentAccess, {
    getMyGrant: scope => (input, agent, channel) => scope.grants(authorized(agent, channel), String(input.path.group)),
    requestAgentScope: scope => (input, agent, channel) => scope.request(authorized(agent, channel), String(input.path.group),
      input.body as ScopeInput, String(input.header['Idempotency-Key'])),
    getAgentScopeRequest: scope => (input, agent, channel) => scope.requestStatus(authorized(agent, channel), String(input.path.requestId)),
    getAgentEdition: scope => (input, agent, channel) => scope.edition(authorized(agent, channel), String(input.path.group),
      String(input.path.edition), String(input.query.grant), String(input.header['Idempotency-Key'])),
  }),
  apply(ctx) {
    ctx.provide('publishingAgentAccess', publishingAgentAccess(ctx, registrations(process.env.TREESEED_MCP_AGENTS)));
  },
});

function authorized(agent: PublishingAgent | null, channel: 'api' | 'mcp') {
  if (channel !== 'mcp' || agent?.kind !== 'agent') throw unavailable();
  return agent;
}
