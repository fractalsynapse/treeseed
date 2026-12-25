import assert from 'node:assert/strict';
import { test } from 'node:test';
import { knowledgeDeployment } from '../src/knowledge-exchange/deployment.ts';
import { platfolioKnowledgeGateway } from '../src/knowledge-exchange/gateway.ts';

test('hosted Knowledge delivery stays off without pairing and rejects partial pairing', () => {
  const binding = {
    TREESEED_DEPLOY_PROFILE: 'hosted',
    TREESEED_ORIGIN: 'https://tree.example.test',
    TREESEED_TREEDX_REPOSITORY: 'repo_test',
  };
  assert.equal(knowledgeDeployment(binding), undefined);
  assert.throws(() => knowledgeDeployment({
    ...binding, TREESEED_PLATFOLIO_KNOWLEDGE_ORIGIN: 'https://preview.example.test',
  }), /requires an origin, team/);
  assert.ok(knowledgeDeployment({
    ...binding,
    TREESEED_PLATFOLIO_KNOWLEDGE_ORIGIN: 'https://preview.example.test',
    TREESEED_PLATFOLIO_KNOWLEDGE_TEAM_ID: 'preview-team',
    TREESEED_PLATFOLIO_KNOWLEDGE_INSTALLATION_ID: 'tree-preview',
    TREESEED_PLATFOLIO_KNOWLEDGE_REUSE_TERMS: 'Test fixture',
    TREESEED_PLATFOLIO_KNOWLEDGE_PUBLISHER_ACCESS_TOKEN: 'kp_' + 't'.repeat(43),
    TREESEED_PLATFOLIO_KNOWLEDGE_STAGING_ACCESS_KEY: 'fixture',
  }));
});

test('Knowledge withdrawal sends credentials to the selected private or public route only', async () => {
  const calls: { path: string; method: string | undefined; redirect: RequestRedirect | undefined; headers: Headers }[] = [];
  const request: typeof fetch = async (url, init) => {
    assert.ok(url instanceof URL);
    assert.equal(url.origin, 'https://preview.example.test');
    calls.push({ path: url.pathname, method: init?.method, redirect: init?.redirect, headers: new Headers(init?.headers) });
    return new Response(null, { status: 204 });
  };
  for (const stagingKey of ['fixture', undefined]) {
    const gateway = platfolioKnowledgeGateway({ origin: 'https://preview.example.test', teamId: 'team-test',
      credential: 'fixture-publisher', stagingKey, fetch: request });
    await gateway.withdraw({ listingId: 'listing-test', releaseId: 'release-test' }, 'reviewed-withdrawal');
    const sent = calls.at(-1)!;
    assert.equal(sent.path, '/api/v2/' + (stagingKey ? 'staging/' : '') +
      'marketplace/catalogs/treeseed/teams/team-test/knowledge-releases/release-test/withdrawal');
    assert.equal(sent.method, 'PUT');
    assert.equal(sent.redirect, 'error');
    assert.equal(sent.headers.get('Authorization'), 'Bearer fixture-publisher');
    assert.equal(sent.headers.get('X-Platfolio-Staging-Catalog-Key'), stagingKey ?? null);
    assert.equal(sent.headers.get('Idempotency-Key'), 'reviewed-withdrawal');
  }
});
