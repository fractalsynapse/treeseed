import type { Context } from 'cordis';
import type { publishingIdentity } from '../../../../packages/access/src/publishing-identity.ts';
import { AccountRequestError } from '../../../../packages/access/src/publishing-accounts.ts';
import { digestBrowserToken } from '../../../../packages/access/src/session-tokens.ts';
import type { NativeHandler } from '../../../../packages/sdk/src/sdk.ts';

type Identity = Awaited<ReturnType<typeof publishingIdentity>>;
const settings = '/work/account/settings';
const emailsEndpoint = '/work/account/emails';
export async function readAccountJson(request: Request): Promise<Record<string, unknown>> {
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') throw new SyntaxError();
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError();
  let length = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > 8192) { await reader.cancel(); throw new SyntaxError(); }
      chunks.push(chunk.value);
    }
  } finally { reader.releaseLock(); }
  const data: unknown = JSON.parse(Buffer.concat(chunks, length).toString('utf8'));
  if (typeof data !== 'object' || !data || Array.isArray(data)) throw new SyntaxError();
  return data as Record<string, unknown>;
}

function emailAddress(value: unknown) {
  if (typeof value !== 'string' || value.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)) throw new SyntaxError();
  return value.toLowerCase();
}
export function accountBrowser(origin: URL, accounts: Context['publishingAccounts'], identity: Identity,
  cookie: (request: Request) => string | undefined, authorize: (url: string, key: string) => Response) {
  async function session(request: Request) {
    const raw = cookie(request);
    const actor = await identity.actor(raw);
    if (!raw || !actor) throw new AccountRequestError(404, 'not_found', 'The requested account is unavailable.');
    return { raw, principal: { sessionIdentityId: actor.id, digest: digestBrowserToken(raw) } };
  }

  function json(handle: NativeHandler): NativeHandler {
    return async (request, params) => {
      try {
        if (request.method !== 'GET' && request.headers.get('Origin') !== origin.origin) {
          throw new AccountRequestError(403, 'not_authorized', 'Invalid request origin.');
        }
        return await handle(request, params);
      } catch (error) {
        if (error instanceof AccountRequestError) {
          return Response.json({ code: error.code, message: error.message, details: error.details },
            { status: error.status, headers: error.headers });
        }
        if (error instanceof SyntaxError) return Response.json({ message: 'Enter valid account information.' }, { status: 422 });
        return Response.json({ message: 'The account service is temporarily unavailable.' }, { status: 503 });
      }
    };
  }

  function key(request: Request) {
    const value = request.headers.get('Idempotency-Key') ?? '';
    if (!/^[a-zA-Z0-9_-]{8,100}$/.test(value)) throw new SyntaxError();
    return value;
  }
  async function page(request: Request) {
    const { principal } = await session(request).catch(() => ({ principal: null }));
    if (!principal) return null;
    const details = await accounts.read(principal).catch(() => null);
    const displayName = await accounts.displayName(principal);
    return { initial: details, displayName, emailsEndpoint, viewEndpoint: settings, csrf: '', verifyEndpoint: '/work/account/verify',
      beginEndpoint: '/work/account/email', confirmEndpoint: '/work/account/email/{changeId}',
      recoveryPath: '/auth/sign-in', passwordRecoveryPath: '/auth/sign-in' };
  }

  const handlers: Record<string, NativeHandler> = {
    'publishing-account-read': json(async request => Response.json(await accounts.read((await session(request)).principal))),
    'publishing-account-write': json(async request => {
      const { principal } = await session(request);
      const data = await readAccountJson(request);
      if (data.kind === 'display-name' && typeof data.displayName === 'string') {
        const name = data.displayName.trim();
        if (!name || name.length > 240 || /[\u0000-\u001f\u007f]/.test(name)) throw new SyntaxError();
        key(request);
        return Response.json(await accounts.updateDisplayName(principal, name));
      }
      if (data.kind === 'username' && typeof data.username === 'string' && data.username.length <= 100) {
        return Response.json(await accounts.save(principal, { kind: 'username', username: data.username }, key(request)));
      }
      if (data.kind === 'password' && typeof data.newPassword === 'string' && data.newPassword.length >= 12 && data.newPassword.length <= 256) {
        return Response.json(await accounts.save(principal, { kind: 'password', newPassword: data.newPassword }, key(request)));
      }
      throw new AccountRequestError(422, 'invalid_input', 'Enter a username or a password of 12 to 256 characters.');
    }),
    'publishing-account-reauthenticate': json(async request => {
      await session(request);
      const { kind } = await readAccountJson(request);
      if (kind !== 'password' && kind !== 'email') throw new SyntaxError();
      return Response.json({ nextPath: '/work/account/verify?edit=' + kind });
    }),
    'publishing-account-verify-provider': json(async request => {
      const { raw } = await session(request);
      const kind = new URL(request.url).searchParams.get('edit');
      if (kind !== 'password' && kind !== 'email') throw new SyntaxError();
      const proof = await identity.begin({ session: raw, editor: kind });
      return authorize(proof.url.href, proof.key);
    }),
    'publishing-account-email': json(async request => {
      const { principal } = await session(request);
      const { email, purpose } = await readAccountJson(request);
      if (purpose !== undefined && purpose !== 'secondary') throw new SyntaxError();
      return Response.json(await accounts.begin(principal, { kind: 'email', email: emailAddress(email), purpose }, key(request)));
    }),
    'publishing-account-confirm-email': json(async (request, params) => {
      const { principal } = await session(request);
      const { code } = await readAccountJson(request);
      if (typeof code !== 'string' || !/^\d{8}$/.test(code)) throw new SyntaxError();
      return Response.json(await accounts.confirm(principal, params.changeId!, { kind: 'email', code }, key(request)));
    }),
    'publishing-account-list-emails': json(async request => Response.json(await accounts.listEmails((await session(request)).principal))),
    'publishing-account-manage-email': json(async request => {
      const { principal } = await session(request);
      const { action, email: input } = await readAccountJson(request);
      const email = emailAddress(input);
      const requestKey = key(request);
      if (action === 'make-primary') await accounts.promoteEmail(principal, email, requestKey);
      else if (action === 'remove') await accounts.removeEmail(principal, email);
      else throw new SyntaxError();
      return Response.json(await accounts.listEmails(principal));
    }),
  };
  return { handlers, page };
}
