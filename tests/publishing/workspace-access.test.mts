import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, type Locator, type Page } from 'playwright';
import { expect } from '@playwright/test';
import { fixtureSql, origin, realmFixture, show, submitAction } from './state-fixture.mts';
import { captureMockup } from './mockup-capture.mts';

const account = '/work/account/access';
const mail = process.env.TREESEED_ACCEPTANCE_MAIL_ORIGIN;
const password = 'audit-only-password';
const identityOrigin = process.env.TREESEED_ACCEPTANCE_IDENTITY_ORIGIN;

async function enterCredentials(page: Page, username: string, secret = password) {
  await page.locator('#password').waitFor();
  if (await page.locator('#username').isVisible()) await page.locator('#username').fill(username);
  await page.locator('#password').fill(secret);
  await page.locator('#kc-login').click();
}

async function enterProvider(page: Page, username: string) {
  await page.waitForURL(url => url.origin === identityOrigin, { timeout: 12_000 });
  const confirmation = page.getByRole('button', { name: /log\s*out|sign\s*out/i });
  await expect(confirmation.or(page.locator('#password'))).toBeVisible({ timeout: 12_000 });
  if (await confirmation.isVisible()) await confirmation.click();
  await enterCredentials(page, username);
}

async function signIn(page: Page, username: string, secret = password) {
  await page.goto('/auth/sign-in');
  await enterCredentials(page, username, secret);
  await page.waitForURL(origin + '/work');
}

async function post(page: Page, path: string, form: Locator, action: string, values: Record<string, string>, status = 303) {
  const hidden = await form.locator('input[type=hidden]').evaluateAll(nodes =>
    Object.fromEntries(nodes.map(node => [node.getAttribute('name'), node.getAttribute('value')])));
  return submitAction(page, path, { ...hidden, ...values, action }, status);
}

async function messageTo(address: string) {
  let id: string | undefined;
  await expect.poll(async () => {
    const list = await fetch(mail + '/api/v1/search?query=' + encodeURIComponent('to:' + address)).then(response => response.json());
    id = list.messages?.[0]?.ID;
    return Boolean(id);
  }, { timeout: 20_000 }).toBe(true);
  return fetch(mail + '/api/v1/message/' + id).then(response => response.json());
}

test('the publication profile sends invitations and enforces recipient-bound group access', { skip: !origin || !mail }, async () => {
  const browser = await chromium.launch();
  try {
    const admin = await browser.newPage({ baseURL: origin });
    const recipient = await browser.newPage({ baseURL: origin });
    const other = await browser.newPage({ baseURL: origin });
    await signIn(admin, 'admin');
    await signIn(recipient, 'reader');
    await signIn(other, 'invitation-control');
    await submitAction(admin, '/work/groups', { name: 'Invitation audit group' });
    await admin.goto('/work');
    const group = (await admin.getByRole('link', { name: 'Invitation audit group' }).getAttribute('href'))!;
    const invitations = group + '/invitations';
    await show(admin, invitations, 'Group invitations', 'group-invitations-empty');
    assert.equal((await recipient.request.get(invitations)).status(), 404);
    const issue = admin.locator('form').filter({ has: admin.getByRole('button', { name: 'Send invitation' }) });
    await post(admin, invitations, issue, 'issue', { email: 'reader@treeseed.local', role: 'editor', csrf: 'invalid' }, 403);
    await post(admin, invitations, issue, 'issue', { email: 'reader@treeseed.local', role: 'editor' });
    const message = await messageTo('reader@treeseed.local');
    const path = new URL(message.Text.match(/https?:\/\/\S+\/work\/invitations\/[0-9a-f-]{36}/)![0]).pathname;
    await admin.reload();
    await admin.getByRole('link', { name: 'Invitation link' }).waitFor();
    await captureMockup(admin, 'group-invitations-delivered');
    assert.equal((await other.request.get(path)).status(), 404);
    await show(recipient, path, 'Working group invitation', 'group-invitation-review');
    const accept = recipient.locator('form').filter({ has: recipient.getByRole('button', { name: 'Accept invitation' }) });
    await post(recipient, path, accept, 'accept', {});
    assert.equal((await recipient.goto(group))?.status(), 200);
    assert.equal((await recipient.request.get(path)).status(), 404);
    assert.equal(fixtureSql(`SELECT m.role FROM tree_members m JOIN tree_users u ON m.user_id=u.id WHERE u.email='reader@treeseed.local' AND m.group_id='${group.split('/').at(-1)}'`), 'editor');

    await post(admin, invitations, issue, 'issue', { email: 'new-publisher@treeseed.local', role: 'publisher' });
    const setup = await messageTo('new-publisher@treeseed.local');
    assert.match(setup.HTML, /login-actions\/action-token/);
    await expect.poll(() => fixtureSql("SELECT delivery FROM publishing_group_invitations WHERE email='new-publisher@treeseed.local'")).toBe('sent');
  } finally {
    await browser.close();
  }
});


test('two fresh Keycloak proofs enable scoped workspace recovery', { skip: !origin || !identityOrigin }, async () => {
  const browser = await chromium.launch();
  try {
    const admin = await browser.newPage({ baseURL: origin });
    const reader = await browser.newPage({ baseURL: origin });
    await signIn(admin, 'admin');
    await signIn(reader, 'reader');
    await show(admin, account, 'Sign-in access');
    await show(reader, account, 'Sign-in access');
    assert.equal(await reader.getByRole('heading', { name: 'Recovery administration' }).count(), 0);
    const broker = admin.locator('form').filter({ has: admin.getByRole('button', { name: 'Save provisioned configuration' }) });
    await post(admin, account, broker, 'broker-configure', {});
    await admin.reload();
    await admin.getByText('Status: configured', { exact: true }).waitFor();
    await captureMockup(admin, 'broker-configured');
    const verify = admin.locator('form').filter({ has: admin.getByRole('button', { name: 'Verify and enable' }) });
    await post(admin, account, verify, 'broker-verify', {}, 409);
    await post(admin, account, verify, 'broker-disable', { reason: 'Audit disabled this unverified provider.' });
    await admin.reload();
    await admin.getByText('Status: disabled', { exact: true }).waitFor();

    const first = fixtureSql("SELECT id FROM tree_users WHERE email='admin@treeseed.local'");
    const second = fixtureSql("SELECT id FROM tree_users WHERE email='reader@treeseed.local'");
    const open = admin.locator('form').filter({ has: admin.getByRole('button', { name: 'Open case' }) });
    const reply = await post(admin, account, open, 'recovery-open', { first, second });
    const review = reply.headers().location;
    await admin.goto(review);
    await captureMockup(admin, 'workspace-recovery-two-proofs');
    await reader.reload();
    const proof = reader.locator('form').filter({ has: reader.getByRole('button', { name: 'Verify TreeSeed account' }) });
    await post(reader, account, proof, 'broker-disable',
      { connection: 'connection_audit', revision: '2', reason: 'Not authorized.' }, 404);
    for (const [page, name] of [[admin, 'admin'], [reader, 'reader']] as const) {
      await page.goto(account);
      await page.getByRole('button', { name: 'Verify TreeSeed account' }).click();
      await enterProvider(page, name);
      await page.waitForURL(origin + account + '?recovery=verified');
      await page.getByText('Your sign-in proof was accepted.').waitFor();
    }
    await admin.goto(review);
    const disposition = admin.locator('form').filter({ has: admin.getByRole('button', { name: /Record decision/ }) });
    await disposition.getByRole('checkbox').evaluateAll(boxes => boxes.forEach(box => (box as HTMLInputElement).checked = true));
    await disposition.getByLabel('Decision reason').fill('The verified accounts belong to separate people.');
    await disposition.getByRole('button', { name: /Record decision/ }).click();
    await admin.getByText('Kept separate.', { exact: false }).waitFor();
    await captureMockup(admin, 'workspace-recovery-resolved');
  } finally {
    await browser.close();
  }
});


function provisionBroker() {
  const create = (resource: string, data: Record<string, unknown>, realm?: string) => {
    realmFixture('create', resource, ...(realm ? ['-r', realm] : []),
      ...Object.entries(data).flatMap(([key, value]) => ['-s', `${key}=${JSON.stringify(value)}`]));
  };
  const upstream = 'publication-audit-broker';
  const external = `${identityOrigin}/realms/${upstream}`;
  const internal = `http://127.0.0.1:8080/realms/${upstream}`;
  const originRealm = 'treeseed';
  const config = {
    clientId: 'tree-audit', clientSecret: 'audit-only-broker-secret', issuer: external,
    authorizationUrl: external + '/protocol/openid-connect/auth',
    tokenUrl: internal + '/protocol/openid-connect/token',
    jwksUrl: internal + '/protocol/openid-connect/certs', useJwksUrl: 'true', validateSignature: 'true',
    defaultScope: 'openid email profile', syncMode: 'IMPORT',
  };
  create('realms', { realm: upstream, enabled: true, sslRequired: 'none' });
  create('clients', { clientId: config.clientId, secret: config.clientSecret, protocol: 'openid-connect',
    enabled: true, standardFlowEnabled: true, redirectUris: [identityOrigin + '/realms/treeseed/broker/audit/endpoint'] }, upstream);
  create('users', { username: 'broker-publisher', email: 'broker-publisher@treeseed.local', enabled: true,
    emailVerified: true, firstName: 'Broker', lastName: 'Publisher' }, upstream);
  realmFixture('set-password', '-r', upstream, '--username', 'broker-publisher', '--new-password', password);
  create('identity-provider/instances', { alias: 'audit', providerId: 'oidc', enabled: true, trustEmail: true, config }, originRealm);
  create('identity-provider/instances/audit/mappers', { name: 'audit-provider', identityProviderAlias: 'audit',
    identityProviderMapper: 'hardcoded-attribute-idp-mapper',
    config: { 'attribute': 'treeseed_provider', 'attribute.value': 'audit', 'syncMode': 'INHERIT' } }, originRealm);
  const [client] = JSON.parse(realmFixture('get', 'clients', '-r', originRealm, '-q', 'clientId=treeseed-web'));
  create(`clients/${client.id}/protocol-mappers/models`, { name: 'broker-origin', protocol: 'openid-connect',
    protocolMapper: 'oidc-usermodel-attribute-mapper', config: {
      'user.attribute': 'treeseed_provider', 'claim.name': 'treeseed_provider',
      'jsonType.label': 'String', 'id.token.claim': 'true',
    } }, originRealm);
}

test('a successful OIDC broker proof enables linking, sign-in, and disablement', { skip: !origin || !identityOrigin }, async () => {
  provisionBroker();
  const browser = await chromium.launch();
  try {
    const admin = await browser.newPage({ baseURL: origin });
    const reader = await browser.newPage({ baseURL: origin });
    await signIn(admin, 'admin');
    await signIn(reader, 'reader');
    await admin.goto(account);
    const settings = admin.locator('form').filter({ has: admin.getByRole('button', { name: 'Save provisioned configuration' }) });
    await post(admin, account, settings, 'broker-configure', {});
    await admin.reload();
    await admin.getByRole('link', { name: 'Test connection' }).click();
    await enterProvider(admin, 'broker-publisher');
    await admin.waitForURL(origin + account + '?test=passed');
    await admin.getByRole('button', { name: 'Verify and enable' }).click();
    await admin.getByText(/Status: verified/).waitFor();
    await captureMockup(admin, 'broker-verified');

    await reader.goto(account);
    await reader.getByRole('button', { name: 'Connect Audit identity broker' }).click();
    await enterProvider(reader, 'broker-publisher');
    await reader.waitForURL(origin + account + '?connected=audit');
    await reader.getByRole('button', { name: 'Disconnect' }).waitFor();

    const linked = await browser.newPage({ baseURL: origin });
    await linked.goto(account);
    await linked.getByRole('link', { name: 'Sign in with Audit identity broker' }).click();
    await enterProvider(linked, 'broker-publisher');
    await linked.waitForURL(origin + '/work');
    assert.equal((await linked.request.get('/work/account/settings')).status(), 404);
    assert.equal(await linked.getByRole('link', { name: 'Invitation audit group' }).count(), 1);

    const disable = admin.locator('form').filter({ has: admin.getByRole('button', { name: 'Disable connection' }) });
    await post(admin, account, disable, 'broker-disable', { reason: 'Audit disablement after successful sign-in.' });
    const guest = await browser.newPage({ baseURL: origin });
    await guest.goto(account);
    assert.equal(await guest.getByRole('link', { name: 'Sign in with Audit identity broker' }).count(), 0);
  } finally {
    await browser.close();
  }
});
