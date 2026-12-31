import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, type Page } from 'playwright';
import { expect } from '@playwright/test';
import sharp from 'sharp';
import { captureMockup } from './mockup-capture.mts';
import { fixtureSql, reviewing } from './state-fixture.mts';

const origin = process.env.TREESEED_ACCEPTANCE_ORIGIN;
const inbox = process.env.TREESEED_ACCEPTANCE_MAIL_ORIGIN;
const initialPassword = 'audit-only-password';
const password = 'correct-breeze-saffron-workspace';

async function signIn(page: Page, username: string, secret = initialPassword) {
  await page.goto('/auth/sign-in');
  await page.locator('#username').fill(username);
  await page.locator('#password').fill(secret);
  await page.locator('#kc-login').click();
  await page.waitForURL(origin + '/work');
}

test('the TreeSeed account edits credentials in its workspace and verifies a new email', { skip: !origin || !inbox }, async () => {
  const browser = await chromium.launch();
  try {
    const account = await browser.newPage({ baseURL: origin });
    await signIn(account, 'account');
    await account.getByRole('link', { name: 'Account', exact: true }).click();
    await account.getByRole('heading', { name: 'Sign-in details' }).waitFor();
    await captureMockup(account, 'account');
    const tabs = account.getByRole('navigation', { name: 'Account settings' });
    await expect(tabs.getByRole('link', { name: 'Profile' })).toHaveAttribute('aria-current', 'page');
    await account.getByLabel('Display name').fill('Harbor Reviewer');
    await account.getByRole('button', { name: 'Save name' }).click();
    await account.getByText('Display name saved.').waitFor();
    await account.reload();
    await expect(account.getByLabel('Display name')).toHaveValue('Harbor Reviewer');
    await account.getByRole('button', { name: 'Change username' }).click();
    await captureMockup(account, 'account-username');
    if (reviewing) {
      await account.getByLabel('New username').fill('admin');
      await account.getByRole('button', { name: 'Save username' }).click();
      await expect(account.getByRole('alert')).toContainText(/already|unavailable/i);
      await captureMockup(account, 'account-username-conflict');
    }
    await account.getByLabel('New username').fill('reviewer');
    const saveUsername = account.waitForResponse(response => response.url().endsWith('/work/account/settings') && response.request().method() === 'PATCH');
    await account.getByRole('button', { name: 'Save username' }).click();
    const usernameResponse = await saveUsername;
    assert.equal(usernameResponse.status(), 200, await usernameResponse.text());
    await account.getByText('Username updated.').waitFor();
    await captureMockup(account, 'account-username-saved');

    if (reviewing) {
      fixtureSql("UPDATE browser_sessions SET authenticated_at=now()-interval '1 hour' WHERE principal_id=(SELECT id FROM tree_users WHERE email='account@treeseed.local')");
      await account.reload();
      await tabs.getByRole('link', { name: 'Emails' }).click();
      await account.getByRole('button', { name: 'Add email' }).click();
      await account.getByRole('heading', { name: 'Verify your sign-in' }).waitFor();
      await captureMockup(account, 'account-reverify-prompt');
      await account.goto('/work/account?edit=email&verification=failed');
      await expect(account.getByRole('alert')).toContainText('couldn’t verify');
      await captureMockup(account, 'account-reverify-failed');
    }
    await account.goto('/work/account/verify?edit=email');
    await account.locator('#password').waitFor();
    await captureMockup(account, 'account-reauthentication');
    if (await account.locator('#username').isVisible()) await account.locator('#username').fill('reviewer');
    await account.locator('#password').fill(initialPassword);
    await account.locator('#kc-login').click();
    await account.waitForURL(origin + '/work/account?edit=email');
    await captureMockup(account, 'account-email');
    const email = 'reviewer-update@treeseed.local';
    await account.getByLabel('New email address').fill(email);
    await account.getByRole('button', { name: 'Send verification code' }).click();
    await account.getByRole('heading', { name: 'Verify your new email' }).waitFor();
    await captureMockup(account, 'account-email-verification');
    let code = '';
    await expect.poll(async () => {
      const { messages } = await (await fetch(inbox + '/api/v1/messages')).json();
      const entry = messages.find((message: { To: { Address: string }[] }) => message.To.some(({ Address }) => Address === email));
      if (entry) {
        const { Text } = await (await fetch(inbox + '/api/v1/message/' + entry.ID)).json();
        code = /\b[0-9]{8}\b/.exec(Text)?.[0] ?? '';
      }
      return code.length;
    }).toBe(8);
    if (reviewing) {
      await account.getByRole('button', { name: 'Resend code' }).click();
      await expect(account.getByRole('alert')).toContainText('Try again');
      await captureMockup(account, 'account-email-resend-wait');
      await account.getByLabel('Verification code').fill(code === '00000000' ? '00000001' : '00000000');
      await account.getByRole('button', { name: 'Verify and save' }).click();
      await expect(account.getByRole('alert')).toContainText('Check the verification code');
      await account.getByLabel('Verification code').fill('');
      await captureMockup(account, 'account-email-wrong-code');
    }
    await account.getByLabel('Verification code').fill(code);
    await account.getByRole('button', { name: 'Verify and save' }).click();
    await account.getByText('Email verified.').waitFor();
    await account.getByText(email, { exact: false }).first().waitFor();
    const addresses = async () => await (await account.request.get('/work/account/emails')).json();
    assert.deepEqual(await addresses(), { primary: 'account@treeseed.local', primaryVerified: true, secondary: [email] });
    await account.getByRole('button', { name: 'Make primary' }).click();
    await account.getByText('Primary email updated.').waitFor();
    assert.deepEqual(await addresses(), { primary: email, primaryVerified: true, secondary: ['account@treeseed.local'] });
    await account.setViewportSize({ width: 390, height: 844 });
    const primaryLabel = account.getByText('Primary email', { exact: true });
    assert.ok(await primaryLabel.evaluate(label => {
      const value = label.nextElementSibling!.getBoundingClientRect();
      return label.getBoundingClientRect().bottom <= value.top;
    }));
    await account.setViewportSize({ width: 1440, height: 868 });
    await captureMockup(account, 'account-addresses');
    const primaryRemoval = await account.request.patch('/work/account/emails', {
      headers: { Origin: origin!, 'Idempotency-Key': 'remove-primary-test' }, data: { action: 'remove', email },
    });
    assert.equal(primaryRemoval.status(), 409);
    await account.getByRole('button', { name: 'Remove', exact: true }).click();
    await account.getByRole('button', { name: 'Remove email', exact: true }).click();
    await account.getByText('Email removed.').waitFor();
    assert.deepEqual(await addresses(), { primary: email, primaryVerified: true, secondary: [] });
    await captureMockup(account, 'account-email-saved');

    if (reviewing) {
      await account.getByRole('button', { name: 'Add email' }).click();
      await account.getByLabel('New email address').fill('second-reviewer@treeseed.local');
      fixtureSql("UPDATE publishing_account_sign_in_changes SET created_at=created_at-interval '2 minutes' WHERE proposed_value='reviewer-update@treeseed.local'");
      await account.getByRole('button', { name: 'Send verification code' }).click();
      await account.getByRole('heading', { name: 'Verify your new email' }).waitFor();
      fixtureSql("UPDATE publishing_account_sign_in_changes SET expires_at=now()-interval '1 second' WHERE proposed_value='second-reviewer@treeseed.local'");
      await account.getByLabel('Verification code').fill('00000000');
      await account.getByRole('button', { name: 'Verify and save' }).click();
      await account.getByRole('button', { name: 'Send new code' }).waitFor();
      await captureMockup(account, 'account-email-expired-code');
      await account.getByRole('button', { name: 'Edit address' }).click();
      await account.getByRole('button', { name: 'Cancel', exact: true }).click();
    }
    await tabs.getByRole('link', { name: 'Password' }).click();
    await account.getByRole('button', { name: 'Change password' }).click();
    await account.getByLabel('New password', { exact: true }).waitFor();
    await captureMockup(account, 'account-password');
    await account.getByLabel('New password', { exact: true }).fill(password);
    if (reviewing) {
      await account.getByLabel('Confirm new password').fill('different-audit-password');
      await account.getByRole('button', { name: 'Save password' }).click();
      await expect(account.getByText(/passwords do not match|passwords don’t match/i)).toBeVisible();
      await captureMockup(account, 'account-password-mismatch');
    }
    await account.getByLabel('Confirm new password').fill(password);
    await account.getByRole('button', { name: 'Save password' }).click();
    await account.getByText('Password updated.').waitFor();
    await captureMockup(account, 'account-password-saved');
    await tabs.getByRole('link', { name: 'Notifications' }).click();
    await expect(tabs.getByRole('link', { name: 'Notifications' })).toHaveAttribute('aria-current', 'page');
    await account.getByRole('button', { name: 'Add notification rule' }).click();
    await account.getByRole('combobox', { name: 'How often', exact: true }).selectOption('daily');
    await account.getByRole('button', { name: 'Save rule' }).click();
    await account.getByText('Daily digest · All accessible books', { exact: true }).waitFor();
    await captureMockup(account, 'account-notifications');
    await account.reload();
    await account.getByText('Daily digest · All accessible books', { exact: true }).waitFor();
    await account.getByRole('button', { name: 'Edit', exact: true }).click();
    await account.getByRole('combobox', { name: 'How often', exact: true }).selectOption('weekly');
    await account.getByRole('button', { name: 'Save rule' }).click();
    await account.getByText('Weekly digest · All accessible books', { exact: true }).waitFor();
    await account.getByRole('button', { name: 'Remove', exact: true }).click();
    await account.getByText('You have no email rules yet.').waitFor();
    for (const width of [1440, 390]) {
      await account.setViewportSize({ width, height: 868 });
      await expect(account.getByRole('link', { name: 'Account', exact: true })).toBeVisible();
      assert.ok(await account.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    }
    await account.setViewportSize({ width: 1440, height: 868 });
    await account.getByRole('button', { name: 'Collapse sidebar' }).click();
    await expect(account.getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute('aria-expanded', 'false');
    await account.reload();
    await expect(account.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
    await account.goto('/work#working-groups');
    await expect(account.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
    await expect(account.getByRole('link', { name: 'Books', exact: true })).toHaveAttribute('aria-current', 'location');
    await account.getByRole('button', { name: 'Expand sidebar' }).click();
    const fresh = await browser.newPage({ baseURL: origin });
    await signIn(fresh, email, password);
    assert.equal((await fresh.request.get('/work/account/settings')).status(), 200);
    if (reviewing) {
      await fresh.goto('/work/account');
      await fresh.getByRole('button', { name: 'Change username' }).click();
      await fresh.getByLabel('New username').fill('retry-reviewer');
      const fail = (route: import('playwright').Route) => route.abort('failed');
      await fresh.route('**/work/account/settings', fail);
      await fresh.getByRole('button', { name: 'Save username' }).click();
      await fresh.getByRole('heading', { name: /Couldn’t confirm the username change/ }).waitFor();
      await captureMockup(fresh, 'account-write-unconfirmed');
      await fresh.getByRole('button', { name: 'Check sign-in details' }).click();
      await fresh.getByRole('heading', { name: 'Sign-in details unavailable' }).waitFor();
      await captureMockup(fresh, 'account-provider-unavailable');
      await fresh.unroute('**/work/account/settings', fail);
      await fresh.getByRole('button', { name: 'Try again' }).click();
      await fresh.getByRole('heading', { name: 'Sign-in details', exact: true }).waitFor();
    }

    const admin = await browser.newPage({ baseURL: origin });
    await signIn(admin, 'admin');
    await admin.goto('/work/branding');
    await admin.getByRole('heading', { name: 'Workspace branding' }).waitFor();
    await captureMockup(admin, 'workspace-branding');
    const logo = await sharp({ create: { width: 24, height: 24, channels: 4, background: '#265443' } }).png().toBuffer();
    const secondAdmin = reviewing ? await browser.newPage({ baseURL: origin }) : undefined;
    if (secondAdmin) {
      await signIn(secondAdmin, 'admin');
      await secondAdmin.goto('/work/branding');
      await secondAdmin.getByLabel('Choose favicon PNG').setInputFiles({ name: 'favicon.png', mimeType: 'image/png', buffer: logo });
      await secondAdmin.getByAltText('Selected favicon').waitFor();
      await captureMockup(secondAdmin, 'branding-selected-preview');
      await admin.getByLabel('Choose logo PNG').setInputFiles({ name: 'oversize.png', mimeType: 'image/png', buffer: Buffer.alloc(1_048_577) });
      await admin.getByText('Choose a PNG up to 1 MiB.').waitFor();
      await captureMockup(admin, 'branding-file-too-large');
      await admin.getByLabel('Choose logo PNG').setInputFiles({ name: 'unreadable.png', mimeType: 'image/png', buffer: Buffer.from('not a PNG') });
      await admin.getByRole('button', { name: 'Save image' }).click();
      await expect(admin.getByRole('alert')).toContainText(/readable PNG/);
      await captureMockup(admin, 'branding-invalid-png');
    }
    await admin.getByLabel('Choose logo PNG').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: logo });
    await admin.getByRole('button', { name: 'Save image' }).click();
    await admin.getByText('Image saved.').waitFor();
    await captureMockup(admin, 'workspace-branding-saved');
    if (secondAdmin) {
      await secondAdmin.getByRole('button', { name: 'Save image' }).click();
      await secondAdmin.getByRole('button', { name: 'Review current settings' }).waitFor();
      await captureMockup(secondAdmin, 'branding-revision-conflict');
      await secondAdmin.getByRole('button', { name: 'Review current settings' }).click();
      await secondAdmin.getByRole('button', { name: 'Save image' }).click();
      await secondAdmin.getByText('Favicon: Uses the separate favicon').waitFor();
      await captureMockup(secondAdmin, 'branding-favicon-override');
      await secondAdmin.getByRole('button', { name: 'Remove favicon' }).click();
      await secondAdmin.getByText('Image removed.').waitFor();
      await admin.reload();
    }
    const settings = await (await admin.request.get('/work/branding/settings')).json();
    assert.match(settings.profile.branding.logoPath, /^\/branding\/logo\//);
    assert.equal((await admin.request.get(settings.profile.branding.logoPath)).status(), 200);
    assert.equal((await account.request.get('/work/branding/settings')).status(), 404);
    await admin.getByRole('button', { name: 'Remove logo' }).click();
    await admin.getByText('Image removed.').waitFor();
    await captureMockup(admin, 'workspace-branding-removed');
  } finally {
    await browser.close();
  }
});
