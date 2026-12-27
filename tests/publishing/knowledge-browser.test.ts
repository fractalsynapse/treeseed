import assert from 'node:assert/strict';
import test from 'node:test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { chromium, type Page } from 'playwright';
import { captureMockup } from './mockup-capture.mts';

const origin = process.env.TREESEED_ACCEPTANCE_ORIGIN;
const directory = process.env.TREESEED_KNOWLEDGE_AUDIT_DIRECTORY;
const listing = 'regional-field-guides';
const release = 'coastal-trail-release';
const guide = 'Coastal trail field guide';

async function signIn(page: Page, username: string) {
  await page.goto('/auth/sign-in');
  await page.locator('#username').fill(username);
  await page.locator('#password').fill('audit-only-password');
  await page.locator('#kc-login').click();
  await page.waitForURL(origin + '/work');
}
async function post(page: Page, path: string, form: Record<string, string>, status: number, site = origin!) {
  const response = await page.request.post(path, { form, headers: { Origin: site }, maxRedirects: 0 });
  assert.equal(response.status(), status, path + ' ' + await response.text());
  return response.headers().location;
}
async function group(page: Page, name: string) {
  await page.goto('/work');
  await page.getByRole('textbox', { name: 'Group name' }).fill(name);
  await page.getByRole('button', { name: 'Create group', exact: true }).click();
  const path = await page.getByRole('link', { name, exact: true }).getAttribute('href');
  assert.ok(path);
  return path;
}

test('the browser reviews, pins and syncs Knowledge with working-group authority', { skip: !origin || !directory }, async () => {
  const browser = await chromium.launch();
  try {
    const admin = await browser.newPage({ baseURL: origin, viewport: { width: 1440, height: 868 } });
    const reader = await browser.newPage({ baseURL: origin, viewport: { width: 1440, height: 868 } });
    await signIn(admin, 'admin');
    await signIn(reader, 'reader');
    const groupPath = await group(admin, 'Field guides');
    const otherGroup = await group(admin, 'Trail planning');
    const path = groupPath + '/knowledge';
    const review = path + '?listing=' + listing + '&release=' + release;

    assert.equal((await reader.request.get(path)).status(), 404);
    await post(admin, groupPath + '/members', { email: 'reader@treeseed.local', role: 'reader' }, 303);
    await admin.goto(groupPath);
    await captureMockup(admin, 'knowledge-group-entry');
    await admin.getByRole('link', { name: 'Knowledge marketplace', exact: true }).click();
    await admin.getByRole('searchbox', { name: 'Search marketplace Knowledge' }).fill('coastal');
    await admin.getByRole('button', { name: 'Search Knowledge', exact: true }).click();
    await expect(admin.getByRole('link', { name: 'Review release containing ' + guide })).toBeVisible();
    await captureMockup(admin, 'knowledge-search');
    await admin.getByRole('link', { name: 'Review release containing ' + guide }).click();
    await expect(admin.getByRole('heading', { name: 'Review exact release' })).toBeVisible();
    await expect(admin.getByText('Copy into a working group with attribution', { exact: false })).toBeVisible();
    const sha256 = await admin.locator('input[name=sha256]').inputValue();
    const pin = { action: 'pin', listing, release, sha256 };
    await captureMockup(admin, 'knowledge-review');

    await reader.goto(review);
    await expect(reader.getByRole('heading', { name: 'Review exact release' })).toBeVisible();
    await expect(reader.getByRole('button', { name: 'Pin this release' })).toHaveCount(0);
    await post(reader, path, pin, 403);
    await post(admin, path, pin, 403, 'https://other.example.org');
    await post(admin, path, { ...pin, sha256: 'f'.repeat(64) }, 409);

    await admin.getByRole('button', { name: 'Pin this release' }).click();
    await expect(admin.getByRole('heading', { name: 'Pinned release' })).toBeVisible();
    const pinnedUrl = new URL(admin.url());
    const pinId = pinnedUrl.searchParams.get('pin')!;
    const sync = { action: 'sync', pin: pinId, sha256 };
    await captureMockup(admin, 'knowledge-pin');
    assert.equal((await admin.request.get(otherGroup + '/knowledge?pin=' + pinId)).status(), 404);
    await post(admin, otherGroup + '/knowledge', sync, 404);
    await post(reader, path, sync, 403);
    await admin.getByRole('button', { name: 'Sync editable copy' }).click();
    await expect(admin.getByRole('heading', { name: 'Sync complete' })).toBeVisible();
    const book = await admin.getByRole('link', { name: 'Open imported book' }).getAttribute('href');
    assert.ok(book);
    await captureMockup(admin, 'knowledge-sync');
    assert.equal(await post(admin, path, sync, 303), pinnedUrl.pathname + pinnedUrl.search);

    await writeFile(join(directory!, 'withdrawn'), '');
    await admin.reload();
    await expect(admin.getByRole('status')).toHaveText('Unavailable');
    await expect(admin.getByText(sha256)).toBeVisible();
    await expect(admin.getByRole('link', { name: 'Open imported book' })).toHaveAttribute('href', book);
    await expect(admin.getByRole('button', { name: 'Sync editable copy' })).toHaveCount(0);
    await captureMockup(admin, 'knowledge-withdrawn');
    await admin.getByRole('link', { name: 'Open imported book' }).click();
    await expect(admin.getByText('The coastal trail opens at dawn.', { exact: false }).first()).toBeVisible();
    await admin.goto(groupPath);
    await expect(admin.getByRole('link', { name: guide, exact: true })).toHaveCount(1);
  } finally {
    await browser.close();
  }
});
