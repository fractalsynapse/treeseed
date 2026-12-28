import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { parse } from 'yaml';
import { treeDxBindingSchema, treeDxBindingValue } from '../../knowledge/src/treedx-binding.ts';
import { publishingIdentityConfig } from '../src/config.ts';

test('hosted sign-in uses the bound public client and keeps the standalone default', () => {
  const runtime = {
    TREESEED_DEPLOY_PROFILE: 'hosted',
    TREESEED_ISSUER: 'https://identity.example.test/realms/publishing',
    TREESEED_ADMIN_EMAIL: 'owner@example.test',
  };
  assert.equal(publishingIdentityConfig(runtime).clientId, 'treeseed-web');
  assert.equal(publishingIdentityConfig({ ...runtime, TREESEED_OIDC_CLIENT_ID: 'app-tree-1' }).clientId, 'app-tree-1');
  assert.throws(() => publishingIdentityConfig({ ...runtime, TREESEED_OIDC_CLIENT_ID: '' }), /TREESEED_OIDC_CLIENT_ID/);
});

test('TreeDX uses deployment binding values only when selected by the locked profile', () => {
  const runtime = { TREESEED_TREEDX_ORIGIN: 'https://shared.example.test', TREESEED_TREEDX_REPOSITORY: 'repo-bound' };
  assert.equal(treeDxBindingValue('origin', { origin: 'https://existing.example.test' }, runtime), 'https://existing.example.test');
  assert.equal(treeDxBindingValue('repository', { repository: 'repo-existing' }, runtime), 'repo-existing');
  assert.equal(treeDxBindingValue('origin', { fromDeployment: true }, runtime), 'https://shared.example.test');
  assert.equal(treeDxBindingValue('repository', { fromDeployment: true }, runtime), 'repo-bound');
  assert.throws(() => treeDxBindingValue('repository', { fromDeployment: true }, {}), /TREESEED_TREEDX_REPOSITORY/);
});

test('TreeDX provider configuration selects exactly one binding source', () => {
  const validate = new Ajv2020({ strict: true }).compile(treeDxBindingSchema('repository'));
  assert.equal(validate({ fromDeployment: true }), true);
  assert.equal(validate({ repository: 'repo-existing' }), true);
  assert.equal(validate({}), false);
  assert.equal(validate({ fromDeployment: true, repository: 'repo-existing' }), false);
});

test('the hosted Compose recipe bundles postgres and declares the shared dependencies', () => {
  const recipe = parse(readFileSync(new URL('../../../compose.platfolio.yaml', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(recipe.services), ['postgres', 'app']);
  assert.deepEqual(recipe.services.app.depends_on, ['postgres']);
  assert.equal(recipe.services.app.environment.DATABASE_URL, null);
  assert.equal(recipe.services.postgres.environment.POSTGRES_PASSWORD, null);
  assert.deepEqual(recipe['x-platfolio'].dependencies.map(({ capability, modes }: { capability: string; modes: string[] }) =>
    ({ capability, modes })), [
    { capability: 'oidc@1', modes: ['shared'] },
    { capability: 'treedx@1', modes: ['shared'] },
  ]);
  assert.deepEqual(recipe['x-platfolio'].dependencies[1].inputs, [
    { service: 'app', input: 'TREESEED_TREEDX_ORIGIN', output: 'origin' },
    { service: 'app', input: 'TREESEED_TREEDX_REPOSITORY', output: 'repository' },
    { service: 'app', input: 'TREESEED_TREEDX_CONTENT_TOKEN', output: 'token' },
  ]);
  assert.deepEqual(recipe['x-platfolio'].dependencies[1].credentialOutputs, { repository: 'value', token: 'secret' });
  assert.equal(recipe.services.app.environment.TREESEED_TREEDX_ORIGIN, null);
  assert.equal(recipe.services.app.environment.TREESEED_TREEDX_REPOSITORY, null);
  assert.equal(recipe.services.app.environment.TREESEED_TREEDX_CONTENT_TOKEN, null);
});
