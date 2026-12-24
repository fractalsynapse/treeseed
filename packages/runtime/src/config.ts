const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);
export const defaultPublishingClientId = 'treeseed-web';

export function publishingOrigin(env: NodeJS.ProcessEnv = process.env) {
  const profile = env.TREESEED_DEPLOY_PROFILE ?? 'local';
  if (profile !== 'local' && profile !== 'hosted') throw new Error('Use the local or hosted TreeSeed deployment profile.');
  const origin = new URL(env.TREESEED_ORIGIN ?? 'http://127.0.0.1:4322');
  if (!['http:', 'https:'].includes(origin.protocol) || origin.href !== origin.origin + '/' ||
      profile === 'hosted' && (origin.protocol !== 'https:' || loopback.has(origin.hostname))) {
    throw new Error('Set TREESEED_ORIGIN to the application origin. Hosted installations require public HTTPS.');
  }
  return origin;
}

export function publishingIdentityConfig(env: NodeJS.ProcessEnv = process.env) {
  const issuer = new URL(env.TREESEED_ISSUER ?? 'http://127.0.0.1:18181/realms/treeseed');
  const identityOrigin = new URL(env.TREESEED_IDENTITY_ORIGIN || issuer.origin);
  if (!['http:', 'https:'].includes(issuer.protocol) || issuer.username || issuer.password ||
      issuer.search || issuer.hash || issuer.pathname.endsWith('/') ||
      env.TREESEED_DEPLOY_PROFILE === 'hosted' && (issuer.protocol !== 'https:' || loopback.has(issuer.hostname)) ||
      !['http:', 'https:'].includes(identityOrigin.protocol) || identityOrigin.href !== identityOrigin.origin + '/') {
    throw new Error('Set a canonical TreeSeed identity issuer and backchannel origin. Hosted installations require a public HTTPS issuer.');
  }
  const email = env.TREESEED_ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) throw new Error('Set TREESEED_ADMIN_EMAIL to the initial administrator’s verified email.');
  const clientId = env.TREESEED_OIDC_CLIENT_ID?.trim() ?? defaultPublishingClientId;
  if (!clientId) throw new Error('Set TREESEED_OIDC_CLIENT_ID to the registered public OpenID Connect client.');
  return { issuer, identityOrigin, email, clientId };
}
