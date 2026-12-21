import type { Json } from '../../runtime/src/digest.ts';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { pageWorkspaceRecords, type PageErrors } from '../../workspace/src/paging.ts';

type Query = Pick<PoolClient, 'query'>;
export type RecoverySubject = { id: string; participantId: string };
export type RecoveryCase<Disposition> = { id: string; revision: number; participant_a: string; participant_b: string; disposition: Disposition | null };
export type RecoveryProof<Provider extends string = string> = {
  participant_id: string; provider: Provider; verified_at: Date | null; expires_at: Date | null; revoked_at: Date | null;
};
export function currentRecoveryProof(proof: RecoveryProof, now: Date) {
  return !proof.revoked_at && proof.verified_at !== null && proof.verified_at <= now && proof.expires_at !== null && proof.expires_at > now;
}
export function recoveryStage(record: RecoveryCase<unknown>, proofs: RecoveryProof[], now: Date): 'resolved' | 'review_ready' | 'proof_required' {
  if (record.disposition) return 'resolved';
  return proofs.length === 2 && proofs.every(proof => currentRecoveryProof(proof, now)) ? 'review_ready' : 'proof_required';
}
export function freshAuthentication(authTime: unknown, issuedAt: Date, now: Date) {
  return typeof authTime === 'number' && Number.isSafeInteger(authTime) && authTime >= Math.floor(issuedAt.getTime() / 1000)
    && authTime <= Math.floor(now.getTime() / 1000) && now.getTime() - issuedAt.getTime() <= 10 * 60_000;
}

export function recoveryRecords<Disposition, Provider extends string>() {
  type Record = RecoveryCase<Disposition>;
  const proofLifetime = 15 * 60_000;
  return {
    async find(db: Query, workspace: string, id: string, lock = false) {
      const { rows: [record] } = await db.query<Record>(`SELECT * FROM identity_recovery_cases WHERE workspace_id = $1 AND id = $2
        ${lock ? 'FOR UPDATE' : ''}`, [workspace, id]);
      return record;
    },
    async open(db: Query, workspace: string, first: RecoverySubject, second: RecoverySubject) {
      const pair = [first.participantId, second.participantId].sort();
      const { rows: [existing] } = await db.query<{ id: string }>(`SELECT id FROM identity_recovery_cases
        WHERE workspace_id = $1 AND participant_a = $2 AND participant_b = $3 AND disposition IS NULL`, [workspace, ...pair]);
      if (existing) return existing.id;
      const id = `recovery_${randomUUID()}`;
      await db.query('INSERT INTO identity_recovery_cases (id, workspace_id, participant_a, participant_b) VALUES ($1,$2,$3,$4)',
        [id, workspace, ...pair]);
      await db.query(`INSERT INTO identity_recovery_proofs (recovery_id, participant_id, identity_id) VALUES ($1,$2,$3),($1,$4,$5)`,
        [id, first.participantId, first.id, second.participantId, second.id]);
      return id;
    },
    async proofs(db: Query, id: string, lock = false) {
      const { rows } = await db.query<RecoveryProof<Provider>>(`SELECT p.participant_id, i.provider, p.verified_at, p.expires_at,
        CASE WHEN i.restore_detached THEN COALESCE(i.revoked_at,i.linked_at) ELSE i.revoked_at END AS revoked_at
        FROM identity_recovery_proofs p JOIN participant_identities i ON i.id = p.identity_id
        WHERE p.recovery_id = $1 AND i.participant_id = p.participant_id ORDER BY p.participant_id ${lock ? 'FOR SHARE OF i' : ''}`, [id]);
      return rows;
    },
    async account(db: Query, workspace: string, account: string) {
      const { rows } = await db.query<Record>(`SELECT * FROM identity_recovery_cases WHERE workspace_id = $1
        AND $2 IN (participant_a, participant_b) ORDER BY id`, [workspace, account]);
      return rows;
    },
    async list(db: Query, workspace: string, after: string, limit: number) {
      const { rows } = await db.query<Record>(`SELECT * FROM identity_recovery_cases
        WHERE workspace_id = $1 AND id COLLATE "C" > $2 ORDER BY id COLLATE "C" LIMIT $3`, [workspace, after, limit]);
      return rows;
    },
    async prove(db: Query, id: string, account: string, provider: Provider, issuer: string, subject: string, now: Date) {
      const { rowCount } = await db.query(`UPDATE identity_recovery_proofs p SET verified_at = $6, expires_at = $7
        FROM participant_identities i WHERE p.recovery_id = $1 AND p.participant_id = $2 AND p.identity_id = i.id
          AND i.provider = $3 AND i.issuer = $4 AND i.subject = $5 AND i.revoked_at IS NULL AND NOT i.restore_detached`,
      [id, account, provider, issuer, subject, now, new Date(now.getTime() + proofLifetime)]);
      if (!rowCount) return false;
      await db.query('UPDATE identity_recovery_cases SET revision = revision + 1 WHERE id = $1', [id]);
      return true;
    },
    async resolve(db: Query, record: Record, disposition: Disposition): Promise<Record> {
      await db.query('UPDATE identity_recovery_cases SET disposition = $2, revision = revision + 1 WHERE id = $1', [record.id, JSON.stringify(disposition)]);
      return { ...record, disposition, revision: record.revision + 1 };
    },
  };
}

type RecoveryActor = { id: string; workspaceId: string };
type Impact<Kind extends string> = { kind: Kind; state: 'present' | 'none' | 'unavailable' };
type Disposition<Kind extends string = string, Choice extends string = string> = {
  decision: Choice; actorId: string; recordedAt: string; reason: string; reviewedCategories: Kind[]; impacts: Impact<Kind>[];
};
type Resolution<Kind extends string, Choice extends string> = {
  expectedRevision: number; decision: Choice; reason: string; reviewedCategories: Kind[];
};

export type RecoveryPolicy<Actor, Kind extends string = string, Choice extends string = string> = {
  categories: readonly Kind[];
  choices: readonly Choice[];
  mayAdminister(actor: Actor): boolean;
  impacts(db: Query, workspace: string, participants: string[]): Promise<Impact<Kind>[]>;
  projectAccount?(db: Query, actor: Actor, proof: RecoveryProof): Promise<Json | undefined>;
  path(id: string): string;
  unavailable(): Error;
  invalid(message: string): Error;
  conflict(message: string): Error;
  idempotencyConflict(message: string): Error;
  pageErrors: PageErrors;
};

export async function accountRecoverySummaries(db: Query, actor: RecoveryActor, now = new Date()) {
  const recovery = recoveryRecords<Disposition, string>();
  const records = await recovery.account(db, actor.workspaceId, actor.id);
  return Promise.all(records.map(async record => {
    const proofs = await recovery.proofs(db, record.id);
    return { id: record.id, state: recoveryStage(record, proofs, now),
      proofRequired: !record.disposition && proofs.some(proof => proof.participant_id === actor.id && !currentRecoveryProof(proof, now)) };
  }));
}

export function workspaceRecovery<Actor extends RecoveryActor, Kind extends string, Choice extends string>(
  data: Pick<PublishingDataAccess, 'identities' | 'commitIntent'>, pool: Pool, policy: RecoveryPolicy<Actor, Kind, Choice>,
) {
  const recovery = recoveryRecords<Disposition<Kind, Choice>, string>();
  type Case = RecoveryCase<Disposition<Kind, Choice>>;

  async function find(db: Query, workspace: string, id: string, lock = false) {
    const record = await recovery.find(db, workspace, id, lock);
    if (!record) throw policy.unavailable();
    return record;
  }

  async function authorizeProof(db: Query, actor: Actor, id: string, provider: string) {
    const record = await find(db, actor.workspaceId, id, true);
    const proofs = await recovery.proofs(db, id, true);
    if (record.disposition || !proofs.some(proof => proof.participant_id === actor.id && proof.provider === provider && !proof.revoked_at)) {
      throw policy.unavailable();
    }
  }

  const impacts = (db: Query, workspace: string, record: Case) => record.disposition?.impacts
    ?? policy.impacts(db, workspace, [record.participant_a, record.participant_b]);

  async function project(db: Query, workspace: string, record: Case, now: Date, viewer?: Actor) {
    const proofs = await recovery.proofs(db, record.id);
    const presented = await Promise.all(proofs.map(async proof => {
      const accountSummary = viewer && currentRecoveryProof(proof, now) ? await policy.projectAccount?.(db, viewer, proof) : undefined;
      return { participantId: proof.participant_id, provider: proof.provider,
        verifiedAt: proof.verified_at?.toISOString() ?? null, expiresAt: proof.expires_at?.toISOString() ?? null,
        ...(accountSummary && { accountSummary }) };
    }));
    const disposition = record.disposition;
    return { id: record.id, state: recoveryStage(record, proofs, now), revision: record.revision,
      impacts: await impacts(db, workspace, record), proofs: presented,
      disposition: disposition && { decision: disposition.decision, actorId: disposition.actorId,
        reason: disposition.reason, recordedAt: disposition.recordedAt }, path: policy.path(record.id) };
  }

  return {
    authorizeProof,
    async proofProviders(actor: Actor, id: string, now = new Date()) {
      const record = await find(pool, actor.workspaceId, id);
      if (record.disposition) return [];
      const proofs = await recovery.proofs(pool, id);
      return proofs.filter(proof => proof.participant_id === actor.id && !proof.revoked_at && !currentRecoveryProof(proof, now))
        .map(proof => proof.provider);
    },
    async open(workspace: string, first: RecoverySubject, second: RecoverySubject) {
      if (first.participantId === second.participantId) throw policy.conflict('Recovery requires two separate participant records.');
      const pair = [first.participantId, second.participantId].sort();
      return inTransaction(pool, async db => {
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify(['member-records', workspace, 'identity-recovery', ...pair])]);
        if (!await data.identities.lockRecoveryPair(db, first, second)) throw policy.unavailable();
        return recovery.open(db, workspace, first, second);
      });
    },
    prove(actor: Actor, id: string, provider: string, issuer: string, subject: string, now: Date) {
      return inTransaction(pool, async db => {
        await authorizeProof(db, actor, id, provider);
        return recovery.prove(db, id, actor.id, provider, issuer, subject, now);
      });
    },
    async read(actor: Actor, id: string, now: Date) {
      if (!policy.mayAdminister(actor)) throw policy.unavailable();
      return project(pool, actor.workspaceId, await find(pool, actor.workspaceId, id), now, actor);
    },
    list(actor: Actor, query: { cursor?: string; limit?: number }, now: Date) {
      if (!policy.mayAdminister(actor)) throw policy.unavailable();
      return pageWorkspaceRecords(pool, actor, query, ['identity-recoveries'], policy.pageErrors, async (after, limit) => {
        const rows = await recovery.list(pool, actor.workspaceId, after, limit);
        return Promise.all(rows.map(record => project(pool, actor.workspaceId, record, now)));
      });
    },
    resolve(actor: Actor, id: string, input: Resolution<Kind, Choice>, key: string, now: Date) {
      if (!policy.mayAdminister(actor)) throw policy.unavailable();
      const reviewed = [...input.reviewedCategories].sort();
      if (reviewed.length !== policy.categories.length || policy.categories.some(kind => !reviewed.includes(kind))) throw policy.invalid('Review every affected category.');
      if (!policy.choices.includes(input.decision)) throw policy.invalid('Select a recovery disposition.');
      const reason = input.reason.trim();
      if (!reason) throw policy.invalid('Enter a reason for the change.');
      return data.commitIntent(pool, {
        workspaceId: actor.workspaceId, actorId: actor.id, operationId: 'recordIdentityRecoveryDisposition', targetId: id, idempotencyKey: key,
        normalizedInput: { ...input, reviewedCategories: reviewed, reason },
      }, {
        async authorize(db) { await find(db, actor.workspaceId, id, true); },
        async execute(db) {
          const record = await find(db, actor.workspaceId, id, true);
          if (record.revision !== input.expectedRevision) throw policy.conflict('This record changed. Reopen it and review the current state.');
          if (recoveryStage(record, await recovery.proofs(db, id, true), now) !== 'review_ready') throw policy.conflict('Both recorded accounts need fresh provider proof.');
          const disposition = { decision: input.decision, actorId: actor.id, reason, recordedAt: now.toISOString(),
            reviewedCategories: reviewed, impacts: await impacts(db, actor.workspaceId, record) };
          return project(db, actor.workspaceId, await recovery.resolve(db, record, disposition), now);
        },
      }, policy.idempotencyConflict);
    },
  };
}
