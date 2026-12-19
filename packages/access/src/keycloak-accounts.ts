import { pollTask } from '../../runtime/src/poll-task.ts';
import { definePlugin } from '../../sdk/src/sdk.ts';

export type RealmCredentials = { clientId: string; clientSecret: string } | { username: string; password: string };
export type RealmRequest = (path?: string, init?: { method?: string; body?: object }) => Promise<Response>;

export function keycloakRealmAdmin(issuer: URL, backchannel: URL, credentials: RealmCredentials) {
  const service = 'clientId' in credentials;
  const tokenUrl = new URL((service ? issuer.pathname : '/realms/master') + '/protocol/openid-connect/token', backchannel);
  const realmPath = '/admin/realms/' + encodeURIComponent(issuer.pathname.split('/').at(-1) ?? '');

  return async (): Promise<RealmRequest> => {
    const form = service
      ? { grant_type: 'client_credentials', client_id: credentials.clientId, client_secret: credentials.clientSecret }
      : { grant_type: 'password', client_id: 'admin-cli', username: credentials.username, password: credentials.password };
    const token = await fetch(tokenUrl, { method: 'POST', body: new URLSearchParams(Object.entries(form)),
      signal: AbortSignal.timeout(5_000), redirect: 'error' });
    if (!token.ok) throw new Error('Identity administration is unavailable.');
    const { access_token } = await token.json() as { access_token?: string };
    if (!access_token) throw new Error('Identity administration returned no authorization.');
    return (path = '', init = {}) => fetch(new URL(realmPath + path, backchannel), {
      method: init.method, headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' },
      body: init.body ? JSON.stringify(init.body) : undefined, signal: AbortSignal.timeout(5_000), redirect: 'error',
    });
  };
}

export async function syncKeycloakPresentation(onDispose: (register: () => () => Promise<void>) => void,
  admin: () => Promise<RealmRequest>, displayName: () => Promise<string>) {
  let lastName: string | undefined;
  async function sync() {
    const name = await displayName();
    if (name === lastName) return;
    const realm = await admin();
    const current = await realm();
    if (!current.ok) throw new Error('The bundled identity realm is unavailable.');
    const settings = await current.json() as { displayName?: string; editUsernameAllowed?: boolean };
    if (settings.displayName !== name || !settings.editUsernameAllowed) {
      const updated = await realm('', { method: 'PUT', body: { displayName: name, editUsernameAllowed: true } });
      if (!updated.ok) throw new Error('The bundled identity realm settings could not be updated.');
    }
    lastName = name;
  }
  await sync();
  onDispose(() => pollTask(sync, () => console.error('The bundled identity profile could not be synchronized.'), 2_000));
}

export type AccountDetails = { username: string; email?: string; emailVerified: boolean };
export type AccountField = 'username' | 'email' | 'password';

type User = { id: string; email: string; emailVerified?: boolean; enabled?: boolean };

async function findUser(realm: RealmRequest, email: string) {
  const users = await realm('/users?' + new URLSearchParams({ email, exact: 'true', max: '2' }));
  if (!users.ok) throw new Error('The intended account could not be found.');
  const matches = ((await users.json()) as User[]).filter(user => user.email?.toLowerCase() === email);
  if (matches.length > 1) throw new Error('The intended account is ambiguous.');
  return matches[0];
}

async function enrollAccount(realm: RealmRequest, item: { email: string; subject?: string | null; displayName?: string | null }) {
  let user = await findUser(realm, item.email);
  if (!user) {
    if (item.subject) throw new Error('The previously enrolled account is unavailable.');
    const [firstName, ...family] = item.displayName?.trim().split(/\s+/) ?? [];
    const created = await realm('/users', { method: 'POST', body: {
      username: item.email, email: item.email, enabled: true, emailVerified: false,
      ...(firstName && { firstName }), ...(family.length > 0 && { lastName: family.join(' ') }),
    } });
    if (!created.ok && created.status !== 409) throw new Error('The account could not be created.');
    user = await findUser(realm, item.email);
  }
  if (!user?.id || user.enabled === false || (item.subject && item.subject !== user.id)) {
    throw new Error('The intended account is unavailable.');
  }
  return user;
}

export function keycloakAccounts(realm: RealmRequest) {
  const userPath = (subject: string) => '/users/' + encodeURIComponent(subject);
  return {
    enroll: (input: Parameters<typeof enrollAccount>[1]) => enrollAccount(realm, input),
    async ensureActionEmailClient(clientId: string, redirectUri: URL) {
      const search = await realm('/clients?' + new URLSearchParams({ clientId }));
      if (!search.ok) throw new Error('The bundled invitation client could not be read.');
      const existing: { id: string; clientId: string; redirectUris: string[] }[] = await search.json();
      const registered = existing.find(client => client.clientId === clientId);
      const redirectUris = [redirectUri.href];
      if (registered?.redirectUris.length === 1 && registered.redirectUris[0] === redirectUris[0]) return;
      const settings = { clientId, redirectUris, publicClient: true, enabled: true, protocol: 'openid-connect',
        standardFlowEnabled: false, directAccessGrantsEnabled: false };
      const configured = registered
        ? await realm('/clients/' + encodeURIComponent(registered.id), { method: 'PUT', body: settings })
        : await realm('/clients', { method: 'POST', body: settings });
      if (!configured.ok && !(configured.status === 409 && !registered)) throw new Error('The bundled invitation client could not be configured.');
    },
    async sendSetup(subject: string, options: { clientId: string; redirect: URL; seconds: number }) {
      const query = new URLSearchParams({ client_id: options.clientId, redirect_uri: options.redirect.href, lifespan: String(options.seconds) });
      const response = await realm(`${userPath(subject)}/execute-actions-email?${query}`,
        { method: 'PUT', body: ['VERIFY_EMAIL', 'UPDATE_PASSWORD'] });
      if (!response.ok) throw new Error('The provider did not confirm sending the account setup email.');
    },
    async read(subject: string): Promise<AccountDetails | undefined> {
      const response = await realm(userPath(subject));
      if (response.status === 404) return;
      if (!response.ok) throw new Error('The identity provider did not return an account.');
      const user = await response.json() as Partial<AccountDetails> & { id?: string; enabled?: boolean };
      if (user.id !== subject || user.enabled === false) return;
      if (typeof user.username !== 'string') throw new Error('The identity provider returned an incomplete account.');
      return { username: user.username, emailVerified: user.emailVerified === true, ...(user.email && { email: user.email }) };
    },
    async write(subject: string, field: AccountField, value: string | null | undefined) {
      const user = userPath(subject);
      const response = await realm(field === 'password' ? `${user}/reset-password` : user, {
        method: 'PUT', body: field === 'password' ? { type: 'password', value, temporary: false }
          : field === 'email' ? { email: value, emailVerified: true } : { username: value },
      }).catch(() => undefined);
      if (response?.ok) return 'saved';
      if (response?.status === 409) return 'conflict';
      if (response && [400, 422].includes(response.status)) return 'rejected';
      if (response && [401, 403, 404].includes(response.status)) return 'unavailable';
      return 'unconfirmed';
    },
  };
}

declare module 'cordis' {
  interface Context {
    identityAccounts: typeof keycloakAccounts;
    identityRealmPresentation: typeof syncKeycloakPresentation;
  }
}

export default definePlugin({
  provides: ['identityAccounts', 'identityRealmPresentation'],
  apply(ctx) {
    ctx.provide('identityAccounts', keycloakAccounts);
    ctx.provide('identityRealmPresentation', syncKeycloakPresentation);
  },
});
