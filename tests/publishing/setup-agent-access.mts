import assert from 'node:assert/strict';
import { realmFixture } from './state-fixture.mts';

const realm = 'treeseed';
const username = process.env.TREESEED_AUDIT_AGENT_SPONSOR === 'admin' ? 'admin' : 'reader';
const [sponsor] = JSON.parse(realmFixture('get', 'users', '-r', realm, '-q', 'username=' + username, '-q', 'exact=true'));
assert.equal(typeof sponsor.id, 'string');

const registrations = [];
for (const { client, name, audience } of [
  { client: 'audit-robin', name: 'Robin', audience: 'treeseed-mcp' },
  { client: 'audit-sparrow', name: 'Sparrow', audience: 'treeseed-mcp' },
  { client: 'audit-other-audience', name: 'Other audience', audience: 'different-service' },
]) {
  const mapper = {
    name: 'MCP audience', protocol: 'openid-connect', protocolMapper: 'oidc-audience-mapper',
    config: { 'included.custom.audience': audience, 'access.token.claim': 'true', 'id.token.claim': 'false' },
  };
  const id = realmFixture('create', 'clients', '-r', realm, '-i', '-s', `clientId=${client}`, '-s', 'enabled=true',
    '-s', 'protocol=openid-connect', '-s', 'publicClient=false', '-s', 'standardFlowEnabled=false',
    '-s', 'directAccessGrantsEnabled=false', '-s', 'serviceAccountsEnabled=true', '-s', 'secret=audit-agent-only',
    '-s', 'protocolMappers=' + JSON.stringify([mapper])).trim();
  const account = JSON.parse(realmFixture('get', `clients/${id}/service-account-user`, '-r', realm));
  assert.equal(typeof account.id, 'string');
  registrations.push({ subject: account.id, client, name, sponsor: sponsor.id });
}
console.log(JSON.stringify(registrations));
