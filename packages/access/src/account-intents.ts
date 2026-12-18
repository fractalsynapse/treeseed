import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

type Query = Pick<PoolClient, 'query'>;
type LinkIntent = { participantId: string; provider: string; sessionProof: string };
type Editor = 'email' | 'password';

export const accountIntents = {
  async createLink(db: Query, input: LinkIntent & { expiresAt: Date; recoveryId?: string }) {
    const id = `link_${randomUUID()}`;
    await db.query('DELETE FROM identity_link_intents WHERE expires_at <= now()');
    await db.query(`INSERT INTO identity_link_intents (id, participant_id, provider, session_proof, expires_at, recovery_id)
      VALUES ($1,$2,$3,$4,$5,$6)`, [id, input.participantId, input.provider, input.sessionProof, input.expiresAt, input.recoveryId ?? null]);
    return id;
  },
  async consumeLink(db: Query, input: LinkIntent & { id: string }) {
    const { rows: [intent] } = await db.query<{ recoveryId: string | null }>(`DELETE FROM identity_link_intents
      WHERE id=$1 AND participant_id=$2 AND provider=$3 AND session_proof=$4 AND expires_at>now() RETURNING recovery_id AS "recoveryId"`,
    [input.id, input.participantId, input.provider, input.sessionProof]);
    return intent;
  },
  async startReauthentication(db: Query, identity: { id: string; session: string }, editor: Editor, requestKey: string) {
    await db.query('DELETE FROM account_reauthentication_intents WHERE session_digest=$1 AND expires_at<=clock_timestamp()', [identity.session]);
    const { rows: [intent] } = await db.query<{ id: string; editor: Editor; expires_at: Date; used_at: Date | null }>(`INSERT INTO account_reauthentication_intents
      (id, identity_id, session_digest, request_key, editor, expires_at)
      VALUES ($1,$2,$3,$4,$5,clock_timestamp() + interval '10 minutes')
      ON CONFLICT (session_digest, request_key) DO UPDATE SET request_key=EXCLUDED.request_key
      RETURNING id, editor, expires_at, used_at`, [`reauth_${randomUUID()}`, identity.id, identity.session, requestKey, editor]);
    return intent;
  },
  async consumeReauthentication(db: Query, id: string, identity: string, sessionDigest: string) {
    const { rows: [intent] } = await db.query<{ editor: Editor }>(`UPDATE account_reauthentication_intents
      SET used_at=clock_timestamp() WHERE id=$1 AND identity_id=$2 AND session_digest=$3
        AND used_at IS NULL AND expires_at>clock_timestamp() RETURNING editor`, [id, identity, sessionDigest]);
    return intent?.editor;
  },
};
