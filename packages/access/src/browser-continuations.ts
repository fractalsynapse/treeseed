import type { PublishingDataAccess } from '../../runtime/src/data-access.ts';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { validBrowserCsrf } from './session-tokens.ts';

export function browserContinuations({ browserCookie, purpose, operationId, forbidden, conflict }: {
  browserCookie: string; purpose: string; operationId: string; forbidden: () => Error; conflict: (message: string) => Error;
}) {
  const digest = (cookie: string) => createHash('sha256').update(`${purpose}\0${cookie}`).digest('base64url');
  const browserProof = () => randomBytes(32).toString('base64url');
  const browserCsrf = (cookie: string) => digest(cookie);

  function readBrowserCookie(cookieHeader: string | null) {
    const cookies = cookieHeader?.split(';').map((item) => item.trim()).filter((item) => item.startsWith(`${browserCookie}=`));
    if (cookies?.length !== 1) return undefined;
    const value = cookies[0].slice(browserCookie.length + 1);
    return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
  }

  function requireBrowserProof(cookie: string | undefined, csrf: string | null) {
    if (!cookie || !validBrowserCsrf(browserCsrf(cookie), csrf)) throw forbidden();
    return digest(cookie);
  }

  async function issueBrowserIntent(publishing: Pick<PublishingDataAccess, 'commitIntent'>, pool: Pool, input: {
    cookie: string | undefined; csrf: string | null; destination: string; workspaceId: string; idempotencyKey: string;
  }) {
    const browser = requireBrowserProof(input.cookie, input.csrf);
    return publishing.commitIntent(pool, {
      workspaceId: input.workspaceId, actorId: browser, operationId, targetId: input.destination,
      idempotencyKey: input.idempotencyKey, normalizedInput: { destination: input.destination },
    }, {
      async authorize() {},
      async execute(transaction) {
        const id = `intent_${randomUUID()}`;
        const time = new Date(Date.now() + 10 * 60 * 1000);
        await transaction.query('DELETE FROM browser_return_intents WHERE expires_at <= now()');
        await transaction.query('INSERT INTO browser_return_intents (id, browser_digest, destination, expires_at) VALUES ($1,$2,$3,$4)', [id, browser, input.destination, time]);
        return { id, expiresAt: time.toISOString() };
      },
    }, conflict);
  }

  async function consumeBrowserIntent(pool: Pool, id: string, cookie: string | undefined) {
    if (!cookie) return undefined;
    const { rows: [row] } = await pool.query<{ destination: string }>(`
      DELETE FROM browser_return_intents WHERE id = $1 AND browser_digest = $2 AND expires_at > now() RETURNING destination
    `, [id, digest(cookie)]);
    return row?.destination;
  }
  return { browserCookie, browserProof, browserCsrf, readBrowserCookie, issueBrowserIntent, consumeBrowserIntent };
}
