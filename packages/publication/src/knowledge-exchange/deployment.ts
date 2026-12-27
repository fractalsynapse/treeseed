import { publishingOrigin } from '../../../runtime/src/config.ts';

const fields = {
  origin: 'TREESEED_PLATFOLIO_KNOWLEDGE_ORIGIN',
  teamId: 'TREESEED_PLATFOLIO_KNOWLEDGE_TEAM_ID',
  sourceInstallationId: 'TREESEED_PLATFOLIO_KNOWLEDGE_INSTALLATION_ID',
  reuseTerms: 'TREESEED_PLATFOLIO_KNOWLEDGE_REUSE_TERMS',
  credential: 'TREESEED_PLATFOLIO_KNOWLEDGE_PUBLISHER_ACCESS_TOKEN',
  stagingKey: 'TREESEED_PLATFOLIO_KNOWLEDGE_STAGING_ACCESS_KEY',
} as const;

function connectionSettings(env: NodeJS.ProcessEnv): Partial<Record<keyof typeof fields, string>> {
  const packed = env.TREESEED_PLATFOLIO_KNOWLEDGE_CONNECTION_SECRET?.trim();
  if (!packed) return Object.fromEntries(Object.entries(fields).map(([key, name]) => [key, env[name]?.trim()]));
  if (Object.values(fields).some(name => env[name]?.trim())) throw new Error('Choose one Knowledge connection configuration source.');
  try {
    const value: unknown = JSON.parse(packed);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const entries = Object.entries(value);
      if (entries.every(([key, item]) => Object.hasOwn(fields, key) && typeof item === 'string')) {
        return Object.fromEntries(entries.map(([key, item]) => [key, item.trim()]));
      }
    }
  } catch { /* A parse error can quote secret material. */ }
  throw new Error('The Knowledge connection secret is invalid.');
}

export function knowledgeDeployment(env: NodeJS.ProcessEnv = process.env) {
  const { origin, teamId, sourceInstallationId, reuseTerms, credential, stagingKey } = connectionSettings(env);
  const publishing = [teamId, sourceInstallationId, reuseTerms, credential].some(Boolean);
  if (!origin && !stagingKey && !publishing) return;
  if (!origin) throw new Error('Configure a Knowledge marketplace origin.');
  const marketplace = URL.parse(origin);
  if (marketplace?.protocol !== 'https:' || marketplace.href !== marketplace.origin + '/') {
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
