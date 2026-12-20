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

export function keycloakPasswordReset(issuer: URL, clientId: string) {
  const destination = new URL(`${issuer.pathname}/login-actions/reset-credentials`, issuer);
  destination.searchParams.set('client_id', clientId);
  return destination;
}

export async function discoverBrowserIdentity(issuer: URL, backchannel: URL, clientId: string, nonRepudiation = false) {
  const oidc = await import('openid-client');
  const provider = oidcProvider(issuer, backchannel);
  return oidc.discovery(issuer, clientId, { token_endpoint_auth_method: 'none' }, oidc.None(), {
    execute: [...(issuer.protocol === 'http:' ? [oidc.allowInsecureRequests] : []),
      ...(nonRepudiation ? [oidc.enableNonRepudiationChecks] : [])],
    [oidc.customFetch]: (input, init) => provider.fetch(input, {
      ...init, body: init.body instanceof Uint8Array ? new Uint8Array(init.body) : init.body,
    }),
  });
}

export type BrowserIdentityProof = { state: string; verifier: string; nonce: string };

export async function createBrowserIdentity(options: {
  issuer: URL; backchannel: URL; clientId: string; callback: URL; nonRepudiation?: boolean;
}) {
  const oidc = await import('openid-client');
  const { issuer, backchannel, clientId, callback, nonRepudiation } = options;
  const client = await discoverBrowserIdentity(issuer, backchannel, clientId, nonRepudiation);

  return {
    proof(): BrowserIdentityProof {
      return { state: oidc.randomState(), verifier: oidc.randomPKCECodeVerifier(), nonce: oidc.randomNonce() };
    },
    async authorize(proof: BrowserIdentityProof, parameters: Record<string, string>) {
      const url = oidc.buildAuthorizationUrl(client, {
        ...parameters, redirect_uri: callback.href, state: proof.state, nonce: proof.nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(proof.verifier), code_challenge_method: 'S256',
      });
      if (url.origin !== issuer.origin) throw new Error('OIDC authorization origin differs from the configured issuer.');
      return url;
    },
    signOut(logoutHint: string, state: string) {
      return oidc.buildEndSessionUrl(client, {
        id_token_hint: logoutHint, post_logout_redirect_uri: callback.href, state,
      });
    },
    complete(url: string, proof: BrowserIdentityProof, maxAge?: number) {
      const returned = new URL(callback);
      returned.search = new URL(url).search;
      return oidc.authorizationCodeGrant(client, returned, {
        expectedState: proof.state, pkceCodeVerifier: proof.verifier, expectedNonce: proof.nonce, idTokenExpected: true,
        ...(maxAge !== undefined && { maxAge }),
      });
    },
  };
}
