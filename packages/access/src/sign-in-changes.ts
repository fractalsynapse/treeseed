import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { inTransaction } from '../../runtime/src/postgres.ts';
import { digest, type accountSignInProvider, type Confirmation, type CredentialKind, type DirectChange, type SignInChange } from './account-provider.ts';

const lifetime = 600;
const resendWait = 60;
const maximumAttempts = 5;
const maximumChanges = 5;

type Change = {
  id: string; kind: CredentialKind; request_digest: string; proposed_value: string | null; provider_snapshot: string;
  code_digest: string | null; single_email_proof: boolean; attempts: number;
  state: 'sending' | 'pending' | 'delivery_failed' | 'replaced' | 'writing' | 'unconfirmed' | 'saved';
  confirm_key: string | null; created_at: Date; expires_at: Date; saved_at: Date | null; secondary_email?: boolean;
};
export type AccountIdentity = { id: string; subject: string; session: string; authenticatedAt: Date | null };
export type AccountActor = { sessionIdentityId?: string | null };
export type AccountSignInChangeReason = 'code_incorrect' | 'code_expired' | 'provider_profile_changed' |
  'outcome_unconfirmed' | 'reauthentication_required' | 'delivery_unavailable';
export type AccountProblemCode = 'invalid_input' | 'not_authorized' | 'transition_conflict' | 'idempotency_conflict' | 'rate_limited' | 'unavailable';

export function authenticatedAt(authTime: unknown, now: Date) {
  if (typeof authTime !== 'number' || !Number.isSafeInteger(authTime) || authTime <= 0 || authTime > Math.floor(now.getTime() / 1000)) return undefined;
  return new Date(authTime * 1000);
}

export function hasRecentAuthentication(authTime: Date | null, now: Date) {
  return authTime !== null && authTime <= now && now.getTime() - authTime.getTime() <= 15 * 60_000;
}

type AccountChangeTable = 'account_sign_in_changes' | 'publishing_account_sign_in_changes';

type Dependencies<Actor extends AccountActor> = {
  pool: Pool; provider: ReturnType<typeof accountSignInProvider>; product: string;
  accountModel?: 'workspace' | 'standalone';
  resolveAccount(db: Pick<Pool, 'query'>, actor: Actor, lock?: boolean): Promise<AccountIdentity>;
  onVerifiedEmail(db: PoolClient, actor: Actor, identity: AccountIdentity, address: string, previousPrimary?: string): Promise<unknown>;
  onUnconfirmedEmail(db: PoolClient, actor: Actor, identity: AccountIdentity): Promise<unknown>;
  problem(status: number, code: AccountProblemCode, message: string, details?: { accountSignInChangeReason: AccountSignInChangeReason }, headers?: Record<string, string>): Error;
  unavailableRecord(): Error;
  send: (address: string, code?: string) => Promise<boolean>; secret?: string; now?: () => Date;
  secondaryEmails?: {
    available(db: PoolClient, identity: AccountIdentity, address: string): Promise<boolean>;
    owns(db: PoolClient, identity: AccountIdentity, address: string): Promise<boolean>;
    save(db: PoolClient, identity: AccountIdentity, address: string): Promise<boolean>;
    remove(db: PoolClient, identity: AccountIdentity, address: string): Promise<void>;
  };
};

const addSeconds = (time: Date, seconds: number) => new Date(time.getTime() + seconds * 1000);
const challenge = (row: Pick<Change, 'id' | 'expires_at' | 'created_at'>) => ({
  id: row.id, kind: 'email' as const, expiresAt: row.expires_at.toISOString(), resendAfter: addSeconds(row.created_at, resendWait).toISOString(),
});
const receipt = (row: Pick<Change, 'kind'>, saved: Date) => ({ kind: row.kind, savedAt: saved.toISOString() });
const equal = (left: string, right: string) => left.length === right.length && timingSafeEqual(Buffer.from(left), Buffer.from(right));

export function accountSignInChanges<Actor extends AccountActor>({ pool, product, accountModel = 'workspace', provider, send, secret, now = () => new Date(),
  resolveAccount, onVerifiedEmail, onUnconfirmedEmail, problem, unavailableRecord, secondaryEmails }: Dependencies<Actor>) {
  const table = accountModel === 'standalone' ? 'publishing_account_sign_in_changes' : 'account_sign_in_changes';
  const expired = () => problem(409, 'transition_conflict', 'That code expired. Send a new one to try again.', { accountSignInChangeReason: 'code_expired' });
  const wrongCode = () => problem(422, 'invalid_input', 'Check the verification code and try again.', { accountSignInChangeReason: 'code_incorrect' });
  const profileChanged = () => problem(409, 'transition_conflict', 'Your sign-in details changed. Reopen them and request a new code.', { accountSignInChangeReason: 'provider_profile_changed' });
  const unavailable = () => problem(503, 'unavailable', 'Your sign-in details are temporarily unavailable. Try again.');
  const unconfirmed = () => problem(503, 'unavailable', `${product} couldn’t confirm whether the change was saved.`, { accountSignInChangeReason: 'outcome_unconfirmed' });
  const deliveryFailed = () => problem(503, 'unavailable', `${product} couldn’t deliver the verification code. Try again.`, { accountSignInChangeReason: 'delivery_unavailable' });
  const verifySignIn = () => problem(403, 'not_authorized', 'Verify your sign-in to continue.', { accountSignInChangeReason: 'reauthentication_required' });
  const keyConflict = () => problem(409, 'idempotency_conflict', 'This request key belongs to a different change.');
  const addressUnavailable = () => problem(409, 'transition_conflict', 'That email address is unavailable. Choose another address.');
  const limit = (seconds: number) => problem(429, 'rate_limited', 'Wait before requesting another verification code.', undefined, { 'Retry-After': String(seconds) });

  const key = secret || randomBytes(32);
  const keyId = createHmac('sha256', key).update('key-id').digest('hex').slice(0, 16);
  const codeDigest = (id: string, code: string) => `${keyId}:${createHmac('sha256', key).update(JSON.stringify([id, 'new', code])).digest('hex')}`;

  async function locked<T>(actor: Actor, work: (db: PoolClient, identity: AccountIdentity) => Promise<T>) {
    const result = await inTransaction(pool, async db => {
      if (!actor.sessionIdentityId) throw unavailableRecord();
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`account-sign-in:${actor.sessionIdentityId}`]);
      return work(db, await resolveAccount(db, actor, true));
    });
    // Failures can still record an attempt or an unconfirmed provider write.
    if (result instanceof Error) throw result;
    return result as Exclude<T, Error>;
  }

  async function read(actor: Actor) {
    const identity = await resolveAccount(pool, actor);
    const { details } = await (await provider()).read(identity.subject);
    return { ...details, reauthenticationRequired: !hasRecentAuthentication(identity.authenticatedAt, now()) };
  }

  async function begin(actor: Actor, requested: SignInChange, requestKey: string) {
    const address = requested.email.toLowerCase();
    const secondary = requested.purpose === 'secondary';
    if (secondary && !secondaryEmails) throw unavailableRecord();
    const inputDigest = secondary ? digest(['secondary-email', address]) : digest(['email', address]);
    const code = String(randomInt(100_000_000)).padStart(8, '0');
    const opened = await locked(actor, async (db, identity) => {
      const time = now();
      const earlier = await byRequest(db, table, identity, requestKey);
      if (earlier) {
        if (!earlier.single_email_proof) return expired();
        if (earlier.request_digest !== inputDigest) return keyConflict();
        if (earlier.state === 'sending' || earlier.state === 'delivery_failed') return deliveryFailed();
        return { result: challenge(earlier), deliver: false };
      }
      if (!hasRecentAuthentication(identity.authenticatedAt, time)) return verifySignIn();
      const { rows: [limits] } = await db.query<{ count: number; first: Date | null; last: Date | null }>(
        `SELECT count(*)::integer AS count, min(created_at) AS first,
          max(created_at) FILTER (WHERE state NOT IN ('saved', 'replaced')) AS last FROM ${table}
         WHERE identity_id = $1 AND kind = 'email' AND created_at > $2`, [identity.id, addSeconds(time, -3600)]);
      const available = Math.max(limits.count >= maximumChanges && limits.first ? addSeconds(limits.first, 3600).getTime() : 0,
        limits.last ? addSeconds(limits.last, resendWait).getTime() : 0);
      if (available > time.getTime()) return limit(Math.ceil((available - time.getTime()) / 1000));
      if (await writing(db, table, identity, time)) return unconfirmed();
      const { details, snapshot } = await (await provider()).read(identity.subject);
      if (address === details.email?.toLowerCase()) return problem(422, 'invalid_input', 'Enter a different email address.');
      if (secondaryEmails && !await secondaryEmails.available(db, identity, address)) return addressUnavailable();
      if (secondary && await secondaryEmails!.owns(db, identity, address)) return problem(409, 'transition_conflict', 'This email is already in your account.');

      const row = newChange(time);
      await db.query(`UPDATE ${table} SET state = 'replaced', code_digest = NULL, proposed_value = NULL
        WHERE identity_id = $1 AND kind = 'email' AND ((session_digest = $2 AND state IN ('sending', 'pending')) OR
        (expires_at <= $3 AND state IN ('sending', 'pending', 'writing')))`, [identity.id, identity.session, time]);
      await db.query(`INSERT INTO ${table} (id, identity_id, session_digest, start_key, request_digest, kind, proposed_value,
        provider_snapshot, code_digest, state, created_at, expires_at, single_email_proof)
        VALUES ($1,$2,$3,$4,$5,'email',$6,$7,$8,'sending',$9,$10,true)`, [row.id, identity.id, identity.session, requestKey, inputDigest,
        address, snapshot, codeDigest(row.id, code), row.created_at, row.expires_at]);
      if (secondary) await db.query('UPDATE publishing_account_sign_in_changes SET secondary_email = true WHERE id = $1', [row.id]);
      return { result: challenge(row), deliver: true };
    });
    if (!opened.deliver) return opened.result;
    const delivered = await send(address, code).catch(() => false);
    const result = await pool.query(`UPDATE ${table} SET state = $2,
      code_digest = CASE WHEN $2 = 'pending' THEN code_digest END,
      proposed_value = CASE WHEN $2 = 'pending' THEN proposed_value END
      WHERE id = $1 AND state = 'sending'`, [opened.result.id, delivered ? 'pending' : 'delivery_failed']);
    if (!delivered) throw deliveryFailed();
    if (!result.rowCount) throw expired();
    return opened.result;
  }

  async function save(actor: Actor, requested: DirectChange, requestKey: string) {
    const username = requested.kind === 'username' ? requested.username.trim().toLowerCase() : null;
    const startKey = `direct:${requestKey}`;
    // Only the username is fingerprinted. The password is used just for the provider request.
    const inputDigest = digest([requested.kind, username]);
    const ready = await locked(actor, async (db, identity) => {
      const time = now();
      const earlier = await byRequest(db, table, identity, startKey);
      if (earlier && earlier.request_digest !== inputDigest) return keyConflict();
      if (earlier?.state === 'saved' && earlier.saved_at) return { saved: receipt(earlier, earlier.saved_at) };
      if (earlier?.state === 'writing' || earlier?.state === 'unconfirmed') return unconfirmed();
      if (requested.kind === 'password' && !hasRecentAuthentication(identity.authenticatedAt, time)) return verifySignIn();
      if (username !== null && username.length < 3) return problem(422, 'invalid_input', 'Enter a username of at least three characters.');
      if (await writing(db, table, identity, time)) return unconfirmed();
      const row = earlier ?? newChange(time);
      await db.query(`INSERT INTO ${table} (id, identity_id, session_digest, start_key, request_digest, kind, proposed_value,
        provider_snapshot, state, created_at, expires_at, confirm_key)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'','writing',$8,$9,$10)
        ON CONFLICT (id) DO UPDATE SET state = 'writing', expires_at = EXCLUDED.expires_at, confirm_key = EXCLUDED.confirm_key`,
      [row.id, identity.id, identity.session, startKey, inputDigest, requested.kind, username, time, addSeconds(time, lifetime), requestKey]);
      return { id: row.id };
    });
    if ('saved' in ready) return ready.saved;
    return apply(actor, ready.id, requestKey, requested.kind === 'password' ? requested.newPassword : undefined);
  }

  async function confirm(actor: Actor, changeId: string, proof: Confirmation, requestKey: string) {
    const ready = await locked(actor, async (db, identity) => {
      const row = await findChange(db, table, unavailableRecord, identity, changeId);
      if (row.kind !== 'email' || !row.single_email_proof) return expired();
      if (row.state === 'saved' && row.saved_at) return row.confirm_key === requestKey ? receipt(row, row.saved_at) : expired();
      if (row.state === 'writing' || row.state === 'unconfirmed') return unconfirmed();
      const time = now();
      if (row.state !== 'pending' || row.expires_at <= time || row.attempts >= maximumAttempts || !row.code_digest?.startsWith(`${keyId}:`)) return expired();
      if (!equal(row.code_digest, codeDigest(row.id, proof.code))) {
        await db.query(`UPDATE ${table} SET attempts = attempts + 1 WHERE id = $1`, [row.id]);
        return row.attempts + 1 >= maximumAttempts ? expired() : wrongCode();
      }
      if (await writing(db, table, identity, time)) return unconfirmed();
      if (row.secondary_email) {
        if (!hasRecentAuthentication(identity.authenticatedAt, time)) return verifySignIn();
        if (!row.proposed_value || !await secondaryEmails?.save(db, identity, row.proposed_value)) return addressUnavailable();
        await db.query(`UPDATE ${table} SET state = 'saved', saved_at = $2, confirm_key = $3, proposed_value = NULL,
          code_digest = NULL WHERE id = $1`, [row.id, time, requestKey]);
        return receipt(row, time);
      }
      await db.query(`UPDATE ${table} SET state = 'writing', confirm_key = $2 WHERE id = $1`, [row.id, requestKey]);
      return null;
    });
    return ready ?? apply(actor, changeId, requestKey);
  }

  async function promoteEmail(actor: Actor, address: string, requestKey: string) {
    const aliases = secondaryEmails;
    if (!aliases) throw unavailableRecord();
    const inputDigest = digest(['primary-email', address]);
    const startKey = `primary:${requestKey}`;
    const ready = await locked(actor, async (db, identity) => {
      const earlier = await byRequest(db, table, identity, startKey);
      if (earlier?.request_digest && earlier.request_digest !== inputDigest) return keyConflict();
      if (earlier?.state === 'saved' && earlier.saved_at) return { saved: receipt(earlier, earlier.saved_at) };
      if (earlier?.state === 'unconfirmed') return unconfirmed();
      const time = now();
      if (!hasRecentAuthentication(identity.authenticatedAt, time)) return verifySignIn();
      if (await writing(db, table, identity, time)) return unconfirmed();
      if (!await aliases.owns(db, identity, address)) return unavailableRecord();
      const { snapshot } = await (await provider()).read(identity.subject);
      const row = earlier ?? newChange(time);
      await db.query(`INSERT INTO ${table} (id, identity_id, session_digest, start_key, request_digest, kind, proposed_value,
        provider_snapshot, state, created_at, expires_at, confirm_key)
        VALUES ($1,$2,$3,$4,$5,'email',$6,$7,'writing',$8,$9,$10)
        ON CONFLICT (id) DO UPDATE SET state = 'writing', proposed_value = EXCLUDED.proposed_value, provider_snapshot = EXCLUDED.provider_snapshot,
          expires_at = EXCLUDED.expires_at, confirm_key = EXCLUDED.confirm_key`,
      [row.id, identity.id, identity.session, startKey, inputDigest, address, snapshot, time, addSeconds(time, lifetime), requestKey]);
      return { id: row.id };
    });
    if ('saved' in ready) return ready.saved;
    return apply(actor, ready.id, requestKey);
  }

  async function removeEmail(actor: Actor, address: string) {
    const aliases = secondaryEmails;
    if (!aliases) throw unavailableRecord();
    await locked(actor, async (db, identity) => {
      if (await writing(db, table, identity, now())) return unconfirmed();
      const { details } = await (await provider()).read(identity.subject);
      if (address === details.email?.toLowerCase()) return problem(409, 'transition_conflict', 'Make another address primary first.');
      await aliases.remove(db, identity, address);
    });
  }

  async function apply(actor: Actor, changeId: string, requestKey: string, password?: string) {
    const result = await locked(actor, async (db, identity) => {
      const row = await findChange(db, table, unavailableRecord, identity, changeId);
      if (row.state !== 'writing' || row.confirm_key !== requestKey) return unconfirmed();
      const connection = await provider().catch(() => undefined);
      const latest = await connection?.read(identity.subject).catch(() => undefined);
      if (!connection || !latest) {
        await allowRetry(db, table, row.id);
        return unavailable();
      }
      if (row.expires_at <= now() || (row.kind === 'email' && latest.snapshot !== row.provider_snapshot)) {
        await db.query(`UPDATE ${table} SET state = 'replaced', proposed_value = NULL, code_digest = NULL WHERE id = $1`, [row.id]);
        return row.kind === 'email' && latest.snapshot !== row.provider_snapshot ? profileChanged() : expired();
      }
      if (row.kind === 'password' && !hasRecentAuthentication(identity.authenticatedAt, now())) {
        await allowRetry(db, table, row.id);
        return verifySignIn();
      }
      const promotion = row.kind === 'email' && !row.single_email_proof;
      if (promotion && !hasRecentAuthentication(identity.authenticatedAt, now())) {
        await allowRetry(db, table, row.id);
        return verifySignIn();
      }
      if (row.kind === 'email' && row.proposed_value && secondaryEmails &&
        (!await secondaryEmails.available(db, identity, row.proposed_value) ||
          (promotion && !await secondaryEmails.owns(db, identity, row.proposed_value)))) {
        await allowRetry(db, table, row.id);
        return addressUnavailable();
      }
      const outcome = await connection.write(identity.subject, row.kind, row.proposed_value, password);
      if (outcome === 'saved' || outcome === 'unconfirmed') {
        const updated = row.kind !== 'password' ? (await connection.read(identity.subject).catch(() => undefined))?.details : undefined;
        if ((row.kind === 'password' && outcome === 'saved') || (row.kind === 'username' && updated?.username === row.proposed_value) ||
          (row.kind === 'email' && updated?.email === row.proposed_value && updated.emailVerified)) {
          const saved = now();
          if (row.kind === 'email' && row.proposed_value) await onVerifiedEmail(db, actor, identity, row.proposed_value,
            promotion && latest.details.emailVerified ? latest.details.email : undefined);
          await db.query(`UPDATE ${table} SET state = 'saved', saved_at = $2, proposed_value = NULL,
            code_digest = NULL WHERE id = $1`, [row.id, saved]);
          return { receipt: receipt(row, saved), notify: row.kind === 'email' ? latest.details.email : undefined };
        }
        if (row.kind === 'email') await onUnconfirmedEmail(db, actor, identity);
        await db.query(`UPDATE ${table} SET state = 'unconfirmed', proposed_value = NULL, code_digest = NULL WHERE id = $1`, [row.id]);
        return unconfirmed();
      }
      await allowRetry(db, table, row.id);
      const field = row.kind === 'email' ? 'email address' : row.kind;
      if (outcome === 'conflict') return problem(409, 'transition_conflict', `That ${field} is unavailable. Choose another value.`);
      return outcome === 'unavailable' ? unavailable() : problem(422, 'invalid_input', row.kind === 'password'
        ? 'The new password did not meet the sign-in provider’s requirements. Choose another password.'
        : `That ${field} could not be saved. Choose another value.`);
    });
    if (result.notify) await send(result.notify).catch(() => false);
    return result.receipt;
  }

  return { read, save, begin, confirm, promoteEmail, removeEmail };
}

function newChange(time: Date) {
  return { id: `credential_${randomUUID()}`, created_at: time, expires_at: addSeconds(time, lifetime) };
}

async function writing(db: PoolClient, table: AccountChangeTable, identity: AccountIdentity, time: Date) {
  const { rowCount } = await db.query(`SELECT id FROM ${table}
    WHERE identity_id = $1 AND state = 'writing' AND expires_at > $2 LIMIT 1`, [identity.id, time]);
  return rowCount;
}

async function byRequest(db: PoolClient, table: AccountChangeTable, identity: AccountIdentity, key: string) {
  const { rows: [row] } = await db.query<Change>(`SELECT * FROM ${table}
    WHERE identity_id = $1 AND session_digest = $2 AND start_key = $3`, [identity.id, identity.session, key]);
  return row;
}

async function findChange(db: PoolClient, table: AccountChangeTable, unavailableRecord: () => Error, identity: AccountIdentity, changeId: string) {
  const { rows: [row] } = await db.query<Change>(`SELECT * FROM ${table}
    WHERE id = $1 AND identity_id = $2 AND session_digest = $3 FOR UPDATE`, [changeId, identity.id, identity.session]);
  if (!row) throw unavailableRecord();
  return row;
}

async function allowRetry(db: PoolClient, table: AccountChangeTable, id: string) {
  await db.query(`UPDATE ${table} SET state = 'pending', confirm_key = NULL WHERE id = $1`, [id]);
}
