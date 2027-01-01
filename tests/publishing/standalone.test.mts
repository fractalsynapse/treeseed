import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type Page } from 'playwright';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { publishingClient } from '../../apps/api/src/client.ts';
import { captureMockup } from './mockup-capture.mts';
import { realmFixture, withdrawFixtureRelease } from './state-fixture.mts';

const origin = process.env.TREESEED_ACCEPTANCE_ORIGIN;
const mailOrigin = process.env.TREESEED_ACCEPTANCE_MAIL_ORIGIN;

async function identityEmailLink(recipient: string, identityOrigin: string) {
  for (let attempt = 0; attempt < 25; attempt++) {
    const inbox = await fetch(new URL('/api/v1/messages', mailOrigin));
    assert.equal(inbox.status, 200);
    const { messages } = await inbox.json() as { messages: { ID: string; To: { Address: string }[] }[] };
    const message = messages.find(({ To }) => To.some(({ Address }) => Address === recipient));
    if (message) {
      const response = await fetch(new URL(`/api/v1/message/${message.ID}`, mailOrigin));
      assert.equal(response.status, 200);
      const { Text, HTML } = await response.json() as { Text: string; HTML: string };
      const link = `${HTML}\n${Text}`.match(/https?:\/\/[^\s"<>]+\/login-actions\/action-token\?[^\s"<>]+/)?.[0];
      assert.ok(link, 'The email links to the Keycloak action');
      const url = new URL(link.replaceAll('&amp;', '&'));
      assert.equal(url.origin, identityOrigin);
      return url.href;
    }
    await delay(200);
  }
  assert.fail('The provider email did not reach the audit inbox');
}

test('a group publishes exact linked editions and withdraws their public release', { skip: !origin }, async () => {
  const browser = await chromium.launch();
  try {
    async function signIn(user: string, password = 'audit-only-password') {
      const page = await browser.newPage({ baseURL: origin });
      await page.goto('/auth/sign-in');
      await page.locator('#username').fill(user);
      await page.locator('#password').fill(password);
      await page.locator('#kc-login').click();
      await page.waitForURL(origin + '/work');
      return page;
    }

    async function submit(page: Page, path: string, form: Record<string, string>, status = 303) {
      const response = await page.request.post(path, { form, headers: { Origin: origin! }, maxRedirects: 0 });
      assert.equal(response.status(), status, path + ' ' + await response.text());
      return response.headers().location;
    }

    if (process.env.TREESEED_MOCKUP_DIRECTORY && mailOrigin) {
      const verify = await browser.newPage({ baseURL: origin });
      verify.setDefaultTimeout(8_000);
      await verify.goto('/work');
      await verify.locator('#username').fill('verify');
      await verify.locator('#password').fill('audit-only-password');
      await verify.locator('#kc-login').click();
      await verify.getByRole('heading', { level: 1, name: /verify.*email|email.*verif/i }).waitFor();
      await captureMockup(verify, 'provider-email-verification');
      const link = await identityEmailLink('verify@treeseed.local', new URL(verify.url()).origin);
      await verify.goto(link);
      await verify.waitForURL(origin + '/work');
      await verify.close();

      const setup = await browser.newPage({ baseURL: origin });
      setup.setDefaultTimeout(8_000);
      await setup.goto('/auth/sign-in');
      await setup.locator('#username').fill('temporary');
      await setup.locator('#password').fill('audit-only-password');
      await setup.locator('#kc-login').click();
      await setup.locator('#password-new').waitFor();
      await captureMockup(setup, 'provider-first-password');
      await setup.locator('#password-new').fill('different-setup-audit-password');
      await setup.locator('#password-confirm').fill('different-setup-audit-password');
      await setup.locator('#kc-submit').click();
      await setup.waitForURL(origin + '/work');
      await setup.close();

      const config = JSON.parse(realmFixture('get', 'realms/treeseed', '--fields', 'actionTokenGeneratedByUserLifespan'));
      realmFixture('update', 'realms/treeseed', '-s', 'actionTokenGeneratedByUserLifespan=1');
      try {
        const staleReset = await browser.newPage({ baseURL: origin });
        staleReset.setDefaultTimeout(8_000);
        await staleReset.goto('/auth/sign-in');
        await staleReset.getByRole('link', { name: 'Forgot Password?' }).click();
        await staleReset.locator('#username').fill('temporary@treeseed.local');
        await staleReset.getByRole('button', { name: 'Send reset link' }).click();
        await staleReset.getByRole('heading', { name: 'Check your email' }).waitFor();
        const expiredLink = await identityEmailLink('temporary@treeseed.local', new URL(staleReset.url()).origin);
        await delay(2_100);
        const expired = await browser.newPage({ baseURL: origin });
        expired.setDefaultTimeout(8_000);
        await expired.goto(expiredLink);
        await expired.locator('.treeseed-masthead').waitFor();
        await expired.getByRole('heading', { level: 1, name: /expired|error|sorry/i }).waitFor();
        await captureMockup(expired, 'provider-reset-link-expired');
        await expired.close();
        await staleReset.close();
      } finally {
        realmFixture('update', 'realms/treeseed', '-s', 'actionTokenGeneratedByUserLifespan=' + config.actionTokenGeneratedByUserLifespan);
      }
    }
    const auth = await browser.newPage({ baseURL: origin });
    await auth.goto('/');
    await captureMockup(auth, 'library-empty');
    await auth.goto('/auth/sign-in');
    await auth.locator('.treeseed-masthead').waitFor();
    await captureMockup(auth, 'sign-in');
    await auth.locator('#username').fill('admin');
    await auth.locator('#password').fill('incorrect-password');
    await auth.locator('#kc-login').click();
    await auth.locator('#credential-error').waitFor();
    await captureMockup(auth, 'sign-in-error');
    await auth.getByRole('link', { name: 'Forgot Password?' }).click();
    await auth.getByRole('heading', { name: 'Reset your password' }).waitFor();
    await captureMockup(auth, 'password-reset');
    await auth.locator('#username').fill('reader@treeseed.local');
    await auth.getByRole('button', { name: 'Send reset link' }).click();
    await auth.getByRole('heading', { name: 'Check your email' }).waitFor();
    await captureMockup(auth, 'password-reset-sent');
    const readerPassword = mailOrigin ? 'audit-only-replacement-password' : 'audit-only-password';
    if (mailOrigin) {
      const link = await identityEmailLink('reader@treeseed.local', new URL(auth.url()).origin);
      await auth.goto(link);
      await auth.locator('.treeseed-masthead').waitFor();
      await auth.locator('#password-new').waitFor();
      await captureMockup(auth, 'password-update');
      await auth.locator('#password-new').fill(readerPassword);
      await auth.locator('#password-confirm').fill(readerPassword);
      await auth.locator('#kc-submit').click();
      await auth.locator('#password-new').waitFor({ state: 'hidden' });
      if (process.env.TREESEED_MOCKUP_DIRECTORY) {
        const used = await browser.newPage({ baseURL: origin });
        used.setDefaultTimeout(8_000);
        await used.goto(link);
        await used.locator('.treeseed-masthead').waitFor();
        await used.getByRole('heading', { level: 1, name: /expired|error|sorry|invalid/i }).waitFor();
        await captureMockup(used, 'provider-reset-link-used');
        await used.close();
      }
    }
    await auth.close();

    const admin = await signIn('admin');
    const reader = await signIn('reader', readerPassword);
    await captureMockup(admin, 'workspace-admin-empty');
    await captureMockup(reader, 'workspace-reader-empty');
    await submit(admin, '/work/groups', { name: 'Editors' });
    await admin.goto('/work');
    assert.match(await admin.getByRole('link', { name: 'Account', exact: true }).getAttribute('href') ?? '', /\/work\/account$/);
    const groupUrl = await admin.getByRole('link', { name: 'Editors' }).getAttribute('href');
    assert.ok(groupUrl);
    const group = groupUrl.split('/').at(-1)!;
    if (process.env.TREESEED_MOCKUP_DIRECTORY) {
      assert.equal((await reader.goto(groupUrl))?.status(), 404);
      await captureMockup(reader, 'working-group-denied');
    }
    assert.equal((await reader.request.get(groupUrl)).status(), 404);
    assert.equal((await reader.request.get('/work/search?group=' + group)).status(), 404);
    await submit(admin, groupUrl + '/members', { email: 'reader@treeseed.local', role: 'reader' });
    assert.equal((await reader.request.get(groupUrl)).status(), 200);
    await admin.goto(groupUrl);
    await captureMockup(admin, 'working-group-empty');
    await admin.getByRole('link', { name: 'People', exact: true }).click();
    await admin.getByText('reader@treeseed.local · reader', { exact: true }).waitFor();
    await captureMockup(admin, 'working-group-people');
    await submit(reader, '/work/books', { group, title: 'Denied', markdown: '# Denied' }, 403);

    const book = await submit(admin, '/work/books', { group, title: 'Handbook', markdown: '# Welcome\n\nOriginal wording' });
    await admin.goto(book!);
    const original = await admin.locator('input[name=base]').inputValue();
    await captureMockup(admin, 'book-editor');
    if (process.env.TREESEED_MOCKUP_DIRECTORY) {
      await reader.goto(groupUrl);
      await reader.getByRole('link', { name: 'Handbook', exact: true }).waitFor();
      await captureMockup(reader, 'working-group-reader');
      await reader.goto(book! + '?edition=' + original);
      await reader.getByRole('heading', { name: 'Welcome' }).waitFor();
      await captureMockup(reader, 'book-exact-reader');
      await admin.goto('/work/search?q=nonexistent-wording&group=' + group);
      await captureMockup(admin, 'workspace-search-empty');
    }
    await admin.goto('/work/search?q=Original+wording&group=' + group);
    const searchResult = admin.getByRole('link', { name: 'Handbook', exact: true });
    const exactMatch = book + '?edition=' + original + '#edition-' + original + '-welcome';
    assert.equal(await searchResult.getAttribute('href'), exactMatch);
    await captureMockup(admin, 'workspace-search');
    const secondBook = await submit(admin, '/work/books', { group, title: 'Checklist', markdown: '# Checklist\n\nReview the handbook.', related: original });
    await admin.goto(secondBook!);
    const checklist = await admin.locator('input[name=base]').inputValue();
    const collection = await submit(admin, '/work/collections', { group, title: 'Operations handbook', slug: 'operations' });
    if (process.env.TREESEED_MOCKUP_DIRECTORY) {
      await admin.goto(collection!);
      await admin.getByRole('heading', { name: 'Books in this release' }).waitFor();
      await captureMockup(admin, 'collection-order');
      await reader.goto(collection!);
      await reader.getByRole('heading', { name: 'Release history' }).waitFor();
      await captureMockup(reader, 'collection-reader-private');
    }
    await admin.goto('/work');
    await captureMockup(admin, 'workspace');
    await admin.goto(groupUrl);
    await captureMockup(admin, 'working-group');
    const inputs = { editions: [checklist, original].join(',') };
    await submit(admin, collection + '/publish', inputs, 404);
    const preview = await admin.request.post(collection + '/preview', { form: inputs, headers: { Origin: origin! } });
    assert.equal(preview.status(), 200);
    const review = /name="review" value="([^"]+)"/.exec(await preview.text())?.[1];
    assert.ok(review);
    if (process.env.TREESEED_MOCKUP_DIRECTORY) {
      await submit(admin, groupUrl + '/members', { email: 'reader@treeseed.local', role: 'editor' });
      await reader.goto(groupUrl);
      await captureMockup(reader, 'working-group-editor');
    }
    await submit(admin, groupUrl + '/members', { email: 'reader@treeseed.local', role: 'publisher' });
    if (process.env.TREESEED_MOCKUP_DIRECTORY) {
      await reader.goto(collection!);
      await reader.getByRole('heading', { name: 'Books in this release' }).waitFor();
    }
    await submit(reader, collection + '/publish', { review }, 404);
    await submit(admin, '/work/books', { group, title: 'Handbook', markdown: '# Welcome\n\nUpdated wording', book: book!.split('/').at(-1)!, base: original });
    await admin.goto(book!);
    await admin.getByRole('link', { name: 'Compare', exact: true }).click();
    const comparison = admin.getByRole('region', { name: 'Edition comparison' });
    await comparison.getByRole('heading', { name: 'Welcome' }).waitFor();
    await comparison.getByText('Original wording', { exact: true }).waitFor();
    await comparison.getByText('Updated wording', { exact: true }).waitFor();
    await captureMockup(admin, 'edition-comparison');
    if (process.env.TREESEED_MOCKUP_DIRECTORY) {
      await admin.goto(collection!);
      for (const name of ['Checklist', 'Handbook']) {
        await admin.getByRole('button', { name: 'Add a book' }).click();
        await admin.getByRole('button', { name: 'Add ' + name + ' · Edition 1', exact: true }).click();
      }
      await admin.getByRole('button', { name: 'Save proposal' }).click();
      await admin.getByText('Private proposal saved.').waitFor();
      await admin.getByRole('button', { name: 'Preview release' }).click();
      await admin.getByRole('heading', { name: 'Preview · Operations handbook' }).waitFor();
      await captureMockup(admin, 'release-review');
    }
    const rule = await reader.request.post('/work/account/notification-rules', {
      headers: { Origin: origin! }, data: { event: 'book-updated', frequency: 'real-time', bookIds: [book!.split('/').at(-1)!] },
    });
    assert.equal(rule.status(), 200, await rule.text());
    const exact = await submit(admin, collection + '/publish', { review });
    assert.equal(await submit(admin, collection + '/publish', { review }), exact);
    assert.ok(exact);
    const releaseId = exact.split('/').at(-1)!;
    if (mailOrigin) {
      const { expect } = await import('@playwright/test');
      await expect.poll(async () => {
        const { messages } = await (await fetch(new URL('/api/v1/messages', mailOrigin))).json() as {
          messages: { Subject: string; To: { Address: string }[] }[];
        };
        return messages.filter(message => message.Subject === 'New TreeSeed book editions' &&
          message.To.some(recipient => recipient.Address === 'reader@treeseed.local')).length;
      }, { timeout: 15_000 }).toBe(1);
    }
    const publicApi = publishingClient(new URL(origin!));
    assert.deepEqual(await publicApi.collections(), [{ slug: 'operations', title: 'Operations handbook' }]);
    const published = await publicApi.release('operations', releaseId);
    assert.deepEqual(published.manifest.map(book => book.id), [checklist, original]);
    const mcp = new Client({ name: 'treeseed-publishing-audit', version: '1.0.0' }, {
      versionNegotiation: { mode: { pin: '2026-07-28' } },
    });
    await mcp.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin)));
    try {
      const resource = await mcp.readResource({ uri: `treeseed://collections/operations/releases/${releaseId}` });
      const contents = resource.contents[0];
      assert.ok(contents && 'text' in contents);
      assert.deepEqual(JSON.parse(contents.text), published);
    } finally {
      await mcp.close();
    }


    const visitor = await browser.newPage({ baseURL: origin, viewport: { width: 390, height: 844 } });
    await visitor.goto('/?q=Operations');
    await visitor.getByRole('link', { name: /Operations handbook/ }).waitFor();
    await visitor.goto('/?q=missing-title');
    await visitor.getByRole('heading', { name: 'No collections match your search' }).waitFor();
    await captureMockup(visitor, 'library-no-results');
    await visitor.goto('/');
    await captureMockup(visitor, 'library');
    await admin.goto('/work/account/notices?view=unread');
    await admin.getByText('Published · Operations handbook').waitFor();
    await captureMockup(admin, 'notices-unread');
    await admin.getByRole('button', { name: 'Mark read', exact: true }).click();
    await admin.goto('/work/account/notices?view=unread');
    await admin.getByText('No unread notices.').waitFor();
    await captureMockup(admin, 'notices-caught-up');
    await visitor.goto(exact);
    await captureMockup(visitor, 'collection-reader');
    await visitor.getByRole('link', { name: 'Related book' }).click();
    assert.match(visitor.url(), /#book-/);
    await visitor.locator('article').filter({ hasText: 'Original wording' }).waitFor();
    assert.match(await (await visitor.request.get(exact + '/download')).text(), /Original wording/);
    assert.doesNotMatch(await (await visitor.request.get(exact + '/download')).text(), /Updated wording/);
    if (process.env.TREESEED_MOCKUP_DIRECTORY) {
      await admin.goto(collection! + '?tab=history');
      await admin.getByRole('heading', { name: 'Release history' }).waitFor();
      await captureMockup(admin, 'collection-history');
    }
    await withdrawFixtureRelease(admin, collection!, exact.split('/').at(-1)!);
    assert.equal((await visitor.request.get(exact)).status(), 404);
    assert.equal((await visitor.request.get('/read/operations')).status(), 404);
    assert.equal((await visitor.request.get(exact + '/download')).status(), 404);
    assert.equal(await submit(admin, collection + '/publish', { review }), exact);
    assert.equal((await visitor.request.get(exact)).status(), 404);
    if (process.env.TREESEED_MOCKUP_DIRECTORY) {
      const unavailable = await visitor.goto(exact);
      assert.equal(unavailable?.status(), 404);
      await captureMockup(visitor, 'collection-unavailable');
      await admin.goto(collection! + '?tab=history');
      await admin.getByText('Release 1 · Withdrawn', { exact: true }).waitFor();
      await captureMockup(admin, 'collection-withdrawn');
    }
  } finally {
    await browser.close();
  }
});
