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

export type AccountDetails = { username: string; email?: string; emailVerified: boolean };
export type AccountField = 'username' | 'email' | 'password';

export function keycloakAccounts(realm: RealmRequest) {
  const userPath = (subject: string) => '/users/' + encodeURIComponent(subject);
  return {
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
  }
}

export default definePlugin({
  provides: ['identityAccounts'],
  apply(ctx) {
    ctx.provide('identityAccounts', keycloakAccounts);
  },
});
