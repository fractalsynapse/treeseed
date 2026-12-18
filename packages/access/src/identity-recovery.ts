import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

type Query = Pick<PoolClient, 'query'>;
export type RecoverySubject = { id: string; participantId: string };
export type RecoveryCase<Disposition> = { id: string; revision: number; participant_a: string; participant_b: string; disposition: Disposition | null };
export type RecoveryProof<Provider extends string = string> = {
  participant_id: string; provider: Provider; verified_at: Date | null; expires_at: Date | null; revoked_at: Date | null;
};
export function currentRecoveryProof(proof: RecoveryProof, now: Date) {
  return !proof.revoked_at && proof.verified_at !== null && proof.verified_at <= now && proof.expires_at !== null && proof.expires_at > now;
}
export function recoveryStage(record: RecoveryCase<unknown>, proofs: RecoveryProof[], now: Date) {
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
