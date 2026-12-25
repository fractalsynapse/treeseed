import { publishingOrigin } from '../../../runtime/src/config.ts';

export function knowledgeDeployment(env: NodeJS.ProcessEnv = process.env) {
  const origin = env.TREESEED_PLATFOLIO_KNOWLEDGE_ORIGIN?.trim();
  const teamId = env.TREESEED_PLATFOLIO_KNOWLEDGE_TEAM_ID?.trim();
  const sourceInstallationId = env.TREESEED_PLATFOLIO_KNOWLEDGE_INSTALLATION_ID?.trim();
  const reuseTerms = env.TREESEED_PLATFOLIO_KNOWLEDGE_REUSE_TERMS?.trim();
  const credential = env.TREESEED_PLATFOLIO_KNOWLEDGE_PUBLISHER_ACCESS_TOKEN?.trim();
  const stagingKey = env.TREESEED_PLATFOLIO_KNOWLEDGE_STAGING_ACCESS_KEY?.trim();
  const publishing = [teamId, sourceInstallationId, reuseTerms, credential].some(Boolean);
  if (!origin && !stagingKey && !publishing) return;
  if (!origin) throw new Error('Configure a Knowledge marketplace origin.');
  const marketplace = new URL(origin);
  if (marketplace.protocol !== 'https:' || marketplace.href !== marketplace.origin + '/') {
    throw new Error('Configure the HTTPS origin of the Platfolio Knowledge hub.');
  }
  if (!publishing) return { origin, stagingKey };
  const outboundRepository = env.TREESEED_TREEDX_REPOSITORY?.trim();
  if (!teamId || !sourceInstallationId || !reuseTerms || !credential || !outboundRepository) {
    throw new Error('Knowledge publishing requires an origin, team, source installation, reuse terms, publisher token, and TreeDX repository.');
  }
  if (![teamId, sourceInstallationId].every(value => /^[A-Za-z0-9][A-Za-z0-9._~-]{0,159}$/.test(value)) ||
      !/^kp_[A-Za-z0-9_-]{43}$/.test(credential) || reuseTerms.length > 2000 ||
      publishingOrigin(env).protocol !== 'https:') {
    throw new Error('The Knowledge publishing configuration is invalid.');
  }
  return { origin, stagingKey, publisher: { teamId, sourceInstallationId, reuseTerms, credential, outboundRepository } };
}
