export function oidcProvider(issuer: URL, backchannel: URL) {
  const endpoint = (path: string) => new URL(`${issuer.pathname}/${path}`, backchannel);
  return {
    endpoint,
    async checkDiscovery() {
      const response = await fetch(endpoint('.well-known/openid-configuration'), { signal: AbortSignal.timeout(2_000) });
      if (!response.ok) throw new Error(`OIDC discovery returned ${response.status}.`);
      const data = await response.json();
      if (data.issuer !== issuer.href || new URL(data.authorization_endpoint).origin !== issuer.origin) {
        throw new Error('The local OIDC provider advertised a different issuer or browser origin.');
      }
    },
    async fetch(input: string, options: RequestInit) {
      const url = new URL(input);
      if (url.origin !== issuer.origin) throw new Error('OIDC endpoint differs from the configured issuer origin.');
      return fetch(new URL(url.pathname + url.search, backchannel), options);
    },
  };
}
