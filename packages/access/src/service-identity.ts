import { createRemoteJWKSet, jwtVerify } from 'jose';
import { oidcProvider } from './identity.ts';

export function createServiceIdentity(issuer: URL, backchannel: URL) {
  const provider = oidcProvider(issuer, backchannel);
  const keys = createRemoteJWKSet(provider.endpoint('protocol/openid-connect/certs'), { timeoutDuration: 2_000 });

  return {
    checkDiscovery: provider.checkDiscovery,
    async serviceToken(authorization: string | null, audience: string) {
      if (!authorization?.startsWith('Bearer ')) return null;
      try {
        const { payload } = await jwtVerify(authorization.slice(7), keys, {
          algorithms: ['RS256'], issuer: issuer.href, audience, requiredClaims: ['exp', 'iat', 'sub'],
        });
        if (typeof payload.azp !== 'string' || typeof payload.sub !== 'string') return null;
        return { client: payload.azp, subject: payload.sub, scopes: typeof payload.scope === 'string' ? payload.scope.split(' ') : [] };
      } catch {
        return null;
      }
    },
  };
}

export type ServiceIdentity = ReturnType<typeof createServiceIdentity>;
