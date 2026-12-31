import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { chromium, type Page } from 'playwright';
import { appendFile, mkdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { compileSchema, loadContracts } from '../../packages/sdk/src/contracts.ts';
import { captureMockup } from './mockup-capture.mts';
import { fixtureSql, origin, submitAction } from './state-fixture.mts';

const provider = process.env.TREESEED_ACCEPTANCE_IDENTITY_ORIGIN;
const endpoint = origin ? new URL('/mcp', origin) : undefined;

async function token(client: string) {
  const url = new URL('/realms/treeseed/protocol/openid-connect/token', provider);
  const response = await fetch(url, { method: 'POST', body: new URLSearchParams({
    grant_type: 'client_credentials', client_id: client, client_secret: 'audit-agent-only',
  }) });
  assert.equal(response.status, 200);
  const result = await response.json() as { access_token: string };
  return result.access_token;
}

async function connect(accessToken?: string) {
  const client = new Client({ name: 'treeseed-audit', version: '1' }, {
    versionNegotiation: { mode: { pin: '2026-07-28' } },
  });
  await client.connect(new StreamableHTTPClientTransport(endpoint!, {
    requestInit: accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {},
  }));
  return client;
}

type Request = { requestId: string; status: string; continuation: string; grant?: { grantId: string; remainingUses: number | null } };
type Reply<T> = { ok: true; result: T } | { ok: false; problem: { code: string; message: string } };
const contracts = loadContracts(name => parse(readFileSync(new URL('../../docs/' + name, import.meta.url), 'utf8')));

async function invoke<T>(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  const reply = result.structuredContent as Reply<T>;
  assert.ok(reply, JSON.stringify(result));
  if (reply.ok) {
    const tool = contracts.tools[name]!;
    const validate = compileSchema(contracts.bundle(tool.outputSchema));
    assert.ok(validate(reply), JSON.stringify(validate.errors));
  }
  const directory = process.env.TREESEED_MOCKUP_DIRECTORY;
  if (directory) {
    await mkdir(directory, { recursive: true });
    await appendFile(join(directory, 'agent-mcp.jsonl'), JSON.stringify({ tool: name, arguments: args, reply }) + '\n');
  }
  return reply;
}

const success = <T,>(reply: Reply<T>) => {
  assert.equal(reply.ok, true, JSON.stringify(reply));
  return (reply as { ok: true; result: T }).result;
};
const denied = async (reply: Promise<Reply<unknown>>, code: string) => {
  const result = await reply;
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal((result as { ok: false; problem: { code: string } }).problem.code, code);
};

async function signIn(page: Page, user: string) {
  await page.goto('/auth/sign-in');
  await page.locator('#username').fill(user);
  await page.locator('#password').fill('audit-only-password');
  await page.locator('#kc-login').click();
  await page.waitForURL(origin + '/work');
}

test('a sponsor can approve, use and revoke exact edition access from People through authenticated MCP', { skip: !endpoint || !provider }, async () => {
  const [robinToken, sparrowToken, wrongAudience] = await Promise.all([
    token('audit-robin'), token('audit-sparrow'), token('audit-other-audience'),
  ]);
  const anonymous = await connect();
  const robin = await connect(robinToken);
  const sparrow = await connect(sparrowToken);
  const browser = await chromium.launch();
  try {
    assert.deepEqual((await anonymous.listTools()).tools.map(tool => tool.name).sort(),
      ['getReleasePassage', 'resolvePublicRelease', 'searchKnowledge']);
    assert.deepEqual((await robin.listTools()).tools.map(tool => tool.name).sort(), Object.keys(contracts.tools).sort());
    await assert.rejects(connect(wrongAudience), /401/);
    const admin = await browser.newPage({ baseURL: origin });
    const sponsor = await browser.newPage({ baseURL: origin });
    const enrollment = await browser.newPage({ baseURL: origin });
    await signIn(admin, 'admin');
    await signIn(enrollment, 'reader');
    await enrollment.close();

    await submitAction(admin, '/work/groups', { name: 'Harbor Garden' });
    await admin.goto('/work');
    const groupPath = (await admin.getByRole('link', { name: 'Harbor Garden' }).getAttribute('href'))!;
    const group = groupPath.split('/').at(-1)!;
    await submitAction(admin, groupPath + '/members', { email: 'reader@treeseed.local', role: 'reader' });
    const created = await submitAction(admin, '/work/books', {
      group, title: 'Harbor Garden Handbook',
      markdown: '# Compost care\n\nKeep the pile as damp as a wrung-out sponge.\n\n## Before a rainstorm\n\nCover the pile and check the drainage paths.',
    });
    await admin.goto(created.headers().location);
    const target = await admin.locator('input[name=base]').inputValue();
    const second = await submitAction(admin, '/work/books', {
      group, title: 'Seed Library', markdown: '# Spring seeds\n\nLabel the containers before sorting.',
    });
    await admin.goto(second.headers().location);
    const otherEdition = await admin.locator('input[name=base]').inputValue();

    const publicCollection = (await submitAction(admin, '/work/collections', {
      group, title: 'Compost Field Guides', slug: 'compost-field-guides',
    })).headers().location;
    const preview = await admin.request.post(publicCollection + '/preview', {
      form: { editions: target }, headers: { Origin: origin! },
    });
    assert.equal(preview.status(), 200);
    const review = /name="review" value="([^"]+)"/.exec(await preview.text())?.[1];
    assert.ok(review);
    const release = (await submitAction(admin, publicCollection + '/publish', { review })).headers().location.split('/').at(-1)!;
    const pinnedPublic = { edition: target, release, slug: 'compost-field-guides', section: 'before-a-rainstorm' };
    const publicSaved = success(await invoke<{ url: string }>(robin, 'saveResearchReference', pinnedPublic));
    assert.match(publicSaved.url, /before-a-rainstorm$/);
    const current = () => invoke<{ grants: unknown[] }>(robin, 'getMyGrant', { group });
    const search = (client: Client) => invoke<{ items: { edition: string; grantId: string; groupId: string }[] }>(client, 'searchKnowledge',
      { q: 'wrung-out sponge', scope: 'workspace', group });
    assert.deepEqual(success(await search(robin)).items, []);
    assert.deepEqual(success(await current()).grants, []);
    const newRequest = (key: string, exact = target, maxUses?: 1) => invoke<Request>(robin, 'requestAgentScope', {
      group, key, capability: 'knowledge:read', target: exact, purpose: 'Check the handbook before preparing the compost workshop.',
      ...(maxUses && { maxUses }),
    });
    const lookup = (client: Client, requestId: string) => invoke<Request>(client, 'getAgentScopeRequest', { requestId });
    const read = (client: Client, grant: string, edition: string, key: string) =>
      invoke<{ id: string; markdown: string }>(client, 'getAgentEdition', { group, edition, grant, key });
    const save = (client: Client, grant: string, edition = target, section = 'compost-care') =>
      invoke<{ reference: string; edition: string; url: string; section?: string }>(client, 'saveResearchReference', { group, edition, section, grant });
    const key = randomUUID();
    const awaiting = success(await newRequest(key, target, 1));
    assert.equal(awaiting.status, 'awaiting_sponsor');
    assert.equal(success(await newRequest(key, target, 1)).requestId, awaiting.requestId);
    await denied(newRequest(key, otherEdition, 1), 'conflict');
    await denied(lookup(sparrow, awaiting.requestId), 'not_found');
    const api = await fetch(new URL(`/api/v1/agents/groups/${group}/grants`, origin), {
      headers: { Authorization: `Bearer ${robinToken}` },
    });
    assert.equal(api.status, 401);

    await sponsor.goto(awaiting.continuation);
    await sponsor.locator('#username').fill('reader');
    await sponsor.locator('#password').fill('audit-only-password');
    await sponsor.locator('#kc-login').click();
    await sponsor.waitForURL(origin + awaiting.continuation);
    await sponsor.goto(groupPath);
    await sponsor.getByRole('link', { name: 'People', exact: true }).click();
    await sponsor.getByRole('link', { name: 'Review request' }).click();
    await sponsor.waitForURL(origin + awaiting.continuation);
    await captureMockup(sponsor, 'agent-request-review');
    const form = sponsor.locator('form').filter({ has: sponsor.getByRole('button', { name: 'Grant access' }) });
    const fields = await form.evaluate(element => Object.fromEntries(new FormData(element as HTMLFormElement))) as Record<string,string>;
    const mutation = groupPath + '/agent-access';
    await submitAction(admin, mutation, { ...fields, action: 'approve' }, 403);
    await admin.goto(awaiting.continuation);
    await admin.getByText('This request is unavailable.', { exact: true }).waitFor();
    await admin.goto('/work/account/access');
    const adminCsrf = await admin.locator('input[name=csrf]').first().inputValue();
    await submitAction(admin, mutation, { ...fields, csrf: adminCsrf, action: 'approve' }, 404);
    await submitAction(sponsor, mutation, { ...fields, csrf: '', action: 'approve' }, 403);
    await sponsor.getByRole('button', { name: 'Grant access' }).click();
    await sponsor.getByText('Agent access granted.', { exact: true }).waitFor();
    await captureMockup(sponsor, 'agent-grant-approved');
    await submitAction(sponsor, mutation, { ...fields, action: 'approve' });
    await submitAction(sponsor, mutation, { ...fields, action: 'approve', key: randomUUID() }, 409);
    const approved = success(await lookup(robin, awaiting.requestId));
    const grant = approved.grant!.grantId;
    await denied(save(robin, grant), 'scope_required');
    assert.equal(approved.status, 'approved');
    assert.equal(approved.grant?.remainingUses, 1);
    assert.deepEqual(success(await search(robin)).items, []);
    await denied(read(sparrow, grant, target, randomUUID()), 'scope_required');
    await denied(read(robin, grant, otherEdition, randomUUID()), 'scope_required');
    const requestKeys = [randomUUID(), randomUUID()];
    const racing = await Promise.all(requestKeys.map(readKey => read(robin, grant, target, readKey)));
    assert.equal(racing.filter(reply => reply.ok).length, 1);
    const winner = racing.findIndex(reply => reply.ok);
    const receipt = success(racing[winner]!);
    assert.equal(receipt.id, target);
    assert.match(receipt.markdown, /wrung-out sponge/);
    assert.equal(JSON.stringify(success(await read(robin, grant, target, requestKeys[winner]!))), JSON.stringify(receipt));
    assert.equal(success(await lookup(robin, awaiting.requestId)).status, 'exhausted');

    await sponsor.reload();
    await sponsor.getByRole('link', { name: 'Revoke access', exact: true }).click();
    await sponsor.getByRole('textbox', { name: 'Reason for revoking access' }).fill('The workshop preparation is finished.');
    await captureMockup(sponsor, 'agent-revoke-review');
    await sponsor.getByRole('button', { name: 'Revoke access', exact: true }).click();
    await sponsor.getByText('Agent access revoked.', { exact: true }).waitFor();
    await captureMockup(sponsor, 'agent-grant-revoked');
    await denied(save(robin, grant), 'grant_revoked');
    await denied(read(robin, grant, target, requestKeys[winner]!), 'grant_revoked');
    assert.equal(success(await lookup(robin, awaiting.requestId)).status, 'revoked');
    assert.deepEqual(success(await current()).grants, []);

    const refused = success(await newRequest(randomUUID()));
    await sponsor.goto(refused.continuation);
    await sponsor.getByRole('button', { name: 'Deny request' }).click();
    await sponsor.getByText('Request denied.', { exact: true }).waitFor();
    await captureMockup(sponsor, 'agent-request-denied');
    assert.equal(success(await lookup(robin, refused.requestId)).status, 'denied');

    const expiring = success(await newRequest(randomUUID()));
    await sponsor.goto(expiring.continuation);
    await sponsor.getByRole('combobox', { name: 'Access expires in' }).selectOption('1');
    await sponsor.getByRole('button', { name: 'Grant access' }).click();
    await sponsor.getByText('Agent access granted.', { exact: true }).waitFor();
    const expiringGrant = success(await lookup(robin, expiring.requestId)).grant!.grantId;
    assert.match(expiringGrant, /^grant_[0-9a-f-]+$/);
    fixtureSql(`UPDATE agent_grants SET expires_at=now()-interval '1 second' WHERE id='${expiringGrant}'`);
    await denied(read(robin, expiringGrant, target, randomUUID()), 'grant_expired');

    const final = success(await newRequest(randomUUID()));
    await sponsor.goto(final.continuation);
    await sponsor.getByRole('button', { name: 'Grant access' }).click();
    await sponsor.getByText('Agent access granted.', { exact: true }).waitFor();
    const finalGrant = success(await lookup(robin, final.requestId)).grant!.grantId;
    const [privateHit] = success(await search(robin)).items;
    assert.equal(privateHit?.edition, target);
    assert.equal(privateHit?.grantId, finalGrant);
    assert.equal(privateHit?.groupId, group);
    const saved = success(await save(robin, finalGrant));
    assert.equal(saved.edition, target);
    assert.equal(saved.section, 'compost-care');
    assert.equal(success(await save(robin, finalGrant)).reference, saved.reference);
    await denied(save(sparrow, finalGrant), 'scope_required');
    await denied(save(robin, finalGrant, otherEdition), 'scope_required');
    await denied(save(robin, finalGrant, target, 'missing-section'), 'not_found');
    await sponsor.goto('/work/research');
    assert.equal(await sponsor.getByRole('link', { name: 'Compost care', exact: true }).getAttribute('href'), saved.url);
    await captureMockup(sponsor, 'agent-saved-reference');
    const discoveredEdition = success(await invoke<{ id: string }>(robin, 'getAgentEdition', {
      group: privateHit.groupId, edition: privateHit.edition, grant: privateHit.grantId, key: randomUUID(),
    }));
    assert.equal(discoveredEdition.id, target);
    assert.deepEqual(success(await search(sparrow)).items, []);
    await submitAction(admin, mutation, { ...fields, action: 'revoke', record: finalGrant, reason: 'Other sponsor' }, 403);
    await submitAction(admin, groupPath + '/members', { email: 'reader@treeseed.local', role: 'remove' });
    await denied(save(robin, finalGrant), 'grant_revoked');
    await sponsor.reload();
    await sponsor.getByText('Reference unavailable', { exact: true }).waitFor();
    await denied(read(robin, finalGrant, target, randomUUID()), 'grant_revoked');
    assert.deepEqual(success(await search(robin)).items, []);
    assert.deepEqual(success(await current()).grants, []);
  } finally {
    await Promise.all([anonymous.close(), robin.close(), sparrow.close(), browser.close()]);
  }
});
