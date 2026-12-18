import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, type Page } from 'playwright';
import { expect } from '@playwright/test';
import sharp from 'sharp';
import { captureMockup } from './mockup-capture.mts';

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
    await account.getByRole('button', { name: 'Change username' }).click();
    await account.getByLabel('New username').fill('reviewer');
    const saveUsername = account.waitForResponse(response => response.url().endsWith('/work/account/settings') && response.request().method() === 'PATCH');
    await account.getByRole('button', { name: 'Save username' }).click();
    const usernameResponse = await saveUsername;
    assert.equal(usernameResponse.status(), 200, await usernameResponse.text());
    await account.getByText('Username updated.').waitFor();

    await account.goto('/work/account/verify?edit=email');
    await account.locator('#password').waitFor();
    if (await account.locator('#username').isVisible()) await account.locator('#username').fill('reviewer');
    await account.locator('#password').fill(initialPassword);
    await account.locator('#kc-login').click();
    await account.waitForURL(origin + '/work/account?edit=email');
    const email = 'reviewer-update@treeseed.local';
    await account.getByLabel('New email address').fill(email);
    await account.getByRole('button', { name: 'Send verification code' }).click();
    await account.getByRole('heading', { name: 'Verify your new email' }).waitFor();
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
    await account.getByLabel('Verification code').fill(code);
    await account.getByRole('button', { name: 'Verify and save' }).click();
    await account.getByText('Email updated.').waitFor();
    await account.getByText(email, { exact: false }).first().waitFor();

    await account.getByRole('button', { name: 'Change password' }).click();
    await account.getByLabel('New password', { exact: true }).fill(password);
    await account.getByLabel('Confirm new password').fill(password);
    await account.getByRole('button', { name: 'Save password' }).click();
    await account.getByText('Password updated.').waitFor();
    const fresh = await browser.newPage({ baseURL: origin });
    await signIn(fresh, 'reviewer', password);
    assert.equal((await fresh.request.get('/work/account/settings')).status(), 200);

    const admin = await browser.newPage({ baseURL: origin });
    await signIn(admin, 'admin');
    await admin.goto('/work/branding');
    await admin.getByRole('heading', { name: 'Workspace branding' }).waitFor();
    const logo = await sharp({ create: { width: 24, height: 24, channels: 4, background: '#265443' } }).png().toBuffer();
    await admin.getByLabel('Choose logo PNG').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: logo });
    await admin.getByRole('button', { name: 'Save image' }).click();
    await admin.getByText('Image saved.').waitFor();
    const settings = await (await admin.request.get('/work/branding/settings')).json();
    assert.match(settings.profile.branding.logoPath, /^\/branding\/logo\//);
    assert.equal((await admin.request.get(settings.profile.branding.logoPath)).status(), 200);
    assert.equal((await account.request.get('/work/branding/settings')).status(), 404);
  } finally {
    await browser.close();
  }
});
