import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

type Query = Pick<PoolClient, 'query'>;
type Binding = { participantId: string; provider: string; issuer: string; subject: string };
type Link = { id: string; participantId: string };
type ProviderProof = Omit<Binding, 'participantId'>;

const live = 'revoked_at IS NULL AND NOT restore_detached';

export const participantIdentities = {
  async list(db: Query, participant: string) {
    const { rows } = await db.query<{ id: string; provider: string; linked_at: Date }>(
      `SELECT id, provider, linked_at FROM participant_identities WHERE participant_id = $1 AND ${live} ORDER BY provider, id`, [participant]);
    return rows;
  },
  async find(db: Query, { issuer, subject, provider }: ProviderProof, workspace?: string) {
    const { rows: [row] } = await db.query<Link>(`SELECT i.id, i.participant_id AS "participantId"
      FROM participant_identities i
      WHERE i.issuer=$1 AND i.subject=$2 AND i.provider=$3 AND i.revoked_at IS NULL AND NOT i.restore_detached
        AND ($4::text IS NULL OR EXISTS (SELECT 1 FROM workspace_participants p WHERE p.id=i.participant_id AND p.workspace_id=$4))`,
    [issuer, subject, provider, workspace ?? null]);
    return row;
  },
  async insert(db: Query, { participantId, issuer, subject, provider }: Binding, mode: 'new' | 'fixture' | 'relink' = 'new', linkedAt?: Date) {
    const id = `identity_${randomUUID()}`;
    const conflict = mode === 'fixture' ? 'ON CONFLICT DO NOTHING' : mode === 'relink'
      ? `ON CONFLICT (issuer, subject) WHERE NOT restore_detached DO UPDATE SET revoked_at = NULL, linked_at = now()
         WHERE participant_identities.participant_id = EXCLUDED.participant_id AND participant_identities.provider = EXCLUDED.provider
           AND participant_identities.revoked_at IS NOT NULL` : '';
    const { rows: [row] } = await db.query<Link>(`INSERT INTO participant_identities (id, participant_id, provider, issuer, subject, linked_at)
      VALUES ($1,$2,$3,$4,$5,COALESCE($6,now())) ${conflict} RETURNING id, participant_id AS "participantId"`, [id, participantId, provider, issuer, subject, linkedAt]);
    return row;
  },
  async enroll(db: Query, workspace: string, participantId: string, displayName: string, binding: ProviderProof) {
    const enrolled = await db.query(`INSERT INTO workspace_participants (id, workspace_id, display_name) VALUES ($1,$2,$3)
      ON CONFLICT (id) DO UPDATE SET display_name=EXCLUDED.display_name WHERE workspace_participants.workspace_id=EXCLUDED.workspace_id`,
    [participantId, workspace, displayName]);
    if (!enrolled.rowCount) return;
    await participantIdentities.lockLinks(db, participantId);
    return await participantIdentities.find(db, binding, workspace)
      ?? await participantIdentities.insert(db, { ...binding, participantId }, 'fixture');
  },
  async createParticipant(db: Query, workspace: string, displayName: string, binding: ProviderProof, linkedAt?: Date) {
    const participantId = `participant_${randomUUID()}`;
    await db.query('INSERT INTO workspace_participants (id, workspace_id, display_name) VALUES ($1,$2,$3)', [participantId, workspace, displayName]);
    const identity = await participantIdentities.insert(db, { ...binding, participantId }, 'new', linkedAt);
    return identity;
  },
  async linkedParticipants(db: Query, workspace: string) {
    const { rows } = await db.query<{ id: string; name: string }>(`SELECT p.id, p.display_name AS name
      FROM workspace_participants p WHERE p.workspace_id = $1 AND EXISTS (
        SELECT 1 FROM participant_identities i WHERE i.participant_id = p.id AND i.revoked_at IS NULL AND NOT i.restore_detached)`, [workspace]);
    return rows;
  },
  async participantWithIdentity(db: Query, workspace: string, id: string) {
    const { rowCount } = await db.query(`SELECT 1 FROM workspace_participants p JOIN participant_identities i ON i.participant_id = p.id
      WHERE p.workspace_id = $1 AND p.id = $2 AND i.revoked_at IS NULL LIMIT 1`, [workspace, id]);
    return Boolean(rowCount);
  },
  async addressOwners(db: Query, workspace: string, email: string, scope: { provider?: string; verifiedBy?: Date; attached?: boolean } = {}) {
    const { rows } = await db.query<{ participant_id: string; subject: string; display_name: string | null }>(`
      SELECT i.participant_id, i.subject, p.display_name
      FROM bundled_verified_addresses a JOIN participant_identities i ON i.id = a.identity_id
      LEFT JOIN workspace_participants p ON p.id = i.participant_id AND p.workspace_id = a.workspace_id
      WHERE a.workspace_id = $1 AND a.email = $2 AND i.revoked_at IS NULL
        AND ($3::text IS NULL OR i.provider = $3) AND ($4::timestamptz IS NULL OR a.verified_at <= $4)
        AND (NOT $5::boolean OR NOT i.restore_detached) LIMIT 2`,
    [workspace, email, scope.provider ?? null, scope.verifiedBy ?? null, scope.attached ?? false]);
    return rows;
  },
  async participantForIdentity(db: Query, identity: string) {
    const { rows: [row] } = await db.query<{ participant_id: string }>('SELECT participant_id FROM participant_identities WHERE id = $1', [identity]);
    return row?.participant_id;
  },
  async exactSubject(db: Query, identity: string) {
    const { rows: [row] } = await db.query<{ subject: string }>('SELECT subject FROM participant_identities WHERE id = $1', [identity]);
    return row?.subject;
  },
  async linkedSince(db: Query, identity: string, participant: string, provider: string) {
    const { rows: [row] } = await db.query<{ linked_at: Date }>(`SELECT linked_at FROM participant_identities
      WHERE id = $1 AND participant_id = $2 AND provider = $3 AND revoked_at IS NULL`, [identity, participant, provider]);
    return row?.linked_at;
  },
  async lockRecoveryPair(db: Query, first: Link, second: Link) {
    const { rowCount } = await db.query(`SELECT 1 FROM participant_identities
      WHERE ((id = $1 AND participant_id = $2) OR (id = $3 AND participant_id = $4)) AND ${live} ORDER BY id FOR SHARE`,
    [first.id, first.participantId, second.id, second.participantId]);
    return rowCount === 2;
  },
  async lockLinks(db: Query, participant: string) {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`identity-links:${participant}`]);
  },
  async owned(db: Query, id: string, participant: string) {
    const { rowCount } = await db.query('SELECT 1 FROM participant_identities WHERE id=$1 AND participant_id=$2', [id, participant]);
    return Boolean(rowCount);
  },
  async revoke(db: Query, id: string) {
    await db.query('UPDATE participant_identities SET revoked_at=now() WHERE id=$1', [id]);
  },
  async lockForSession(db: Query, id: string, participant: string) {
    const { rowCount } = await db.query(`SELECT 1 FROM participant_identities WHERE id=$1 AND participant_id=$2 AND ${live} FOR UPDATE`, [id, participant]);
    return Boolean(rowCount);
  },
  async lockReauthentication(db: Query, id: string, proof: ProviderProof) {
    const { rows: [row] } = await db.query<{ participant_id: string }>(`SELECT participant_id FROM participant_identities
      WHERE id=$1 AND issuer=$2 AND subject=$3 AND provider=$4 AND ${live} FOR SHARE`, [id, proof.issuer, proof.subject, proof.provider]);
    return row?.participant_id;
  },
  async accountSubject(db: Query, id: string, participant: string, issuer: string, provider: string, lock: boolean) {
    const { rows: [row] } = await db.query<{ id: string; subject: string }>(`SELECT id, subject FROM participant_identities
      WHERE participant_id=$1 AND id=$2 AND issuer=$3 AND provider=$4 AND revoked_at IS NULL ${lock ? 'FOR SHARE' : ''}`,
    [participant, id, issuer, provider]);
    return row;
  },
  async saveVerifiedAddress(db: Query, identity: string, workspace: string, email: string) {
    await db.query(`INSERT INTO bundled_verified_addresses (identity_id, workspace_id, email, verified_at)
      VALUES ($1,$2,$3,now()) ON CONFLICT (identity_id) DO UPDATE SET email = EXCLUDED.email, verified_at = EXCLUDED.verified_at
      WHERE bundled_verified_addresses.workspace_id = EXCLUDED.workspace_id`, [identity, workspace, email.toLowerCase()]);
  },
  async clearVerifiedAddress(db: Query, identity: string) {
    await db.query('DELETE FROM bundled_verified_addresses WHERE identity_id = $1', [identity]);
  },
  async verifiedAddress(db: Query, workspace: string, identity: string, participant: string, provider: string) {
    const { rows: [row] } = await db.query<{ email: string }>(`SELECT a.email FROM bundled_verified_addresses a
      JOIN participant_identities i ON i.id=a.identity_id AND i.revoked_at IS NULL AND NOT i.restore_detached AND i.provider=$4
      WHERE a.workspace_id=$1 AND a.identity_id=$2 AND i.participant_id=$3`, [workspace, identity, participant, provider]);
    return row?.email;
  },
};
