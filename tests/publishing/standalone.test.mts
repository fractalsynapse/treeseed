import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type Page } from 'playwright';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { publishingClient } from '../../apps/api/src/client.ts';
import { captureMockup } from './mockup-capture.mts';

const origin = process.env.TREESEED_ACCEPTANCE_ORIGIN;
const mailOrigin = process.env.TREESEED_ACCEPTANCE_MAIL_ORIGIN;

async function passwordResetLink(recipient: string, identityOrigin: string) {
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
      assert.ok(link, 'The reset email links to the Keycloak action');
      const url = new URL(link.replaceAll('&amp;', '&'));
      assert.equal(url.origin, identityOrigin);
      return url.href;
    }
    await delay(200);
  }
  assert.fail('The reset email did not reach the audit inbox');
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
      const link = await passwordResetLink('reader@treeseed.local', new URL(auth.url()).origin);
      await auth.goto(link);
      await auth.locator('.treeseed-masthead').waitFor();
      await auth.locator('#password-new').waitFor();
      await captureMockup(auth, 'password-update');
      await auth.locator('#password-new').fill(readerPassword);
      await auth.locator('#password-confirm').fill(readerPassword);
      await auth.locator('#kc-submit').click();
      await auth.locator('#password-new').waitFor({ state: 'hidden' });
    }
    await auth.close();

    const admin = await signIn('admin');
    const reader = await signIn('reader', readerPassword);
    await submit(admin, '/work/groups', { name: 'Editors' });
    await admin.goto('/work');
    assert.match(await admin.getByRole('link', { name: 'Account', exact: true }).getAttribute('href') ?? '', /\/work\/account$/);
    const groupUrl = await admin.getByRole('link', { name: 'Editors' }).getAttribute('href');
    assert.ok(groupUrl);
    const group = groupUrl.split('/').at(-1)!;
    assert.equal((await reader.request.get(groupUrl)).status(), 404);
    assert.equal((await reader.request.get('/work/search?group=' + group)).status(), 404);
    await submit(admin, groupUrl + '/members', { email: 'reader@treeseed.local', role: 'reader' });
    assert.equal((await reader.request.get(groupUrl)).status(), 200);
    await admin.goto(groupUrl);
    await admin.getByText('reader@treeseed.local · reader', { exact: true }).waitFor();
    await submit(reader, '/work/books', { group, title: 'Denied', markdown: '# Denied' }, 403);

    const book = await submit(admin, '/work/books', { group, title: 'Handbook', markdown: '# Welcome\n\nOriginal wording' });
    await admin.goto(book!);
    const original = await admin.locator('input[name=base]').inputValue();
    await captureMockup(admin, 'book-editor');
    await admin.goto('/work/search?q=Original+wording&group=' + group);
    const searchResult = admin.getByRole('link', { name: 'Handbook', exact: true });
    assert.equal(await searchResult.getAttribute('href'), book + '?edition=' + original);
    const secondBook = await submit(admin, '/work/books', { group, title: 'Checklist', markdown: '# Checklist\n\nReview the handbook.', related: original });
    await admin.goto(secondBook!);
    const checklist = await admin.locator('input[name=base]').inputValue();
    const collection = await submit(admin, '/work/collections', { group, title: 'Operations handbook', slug: 'operations' });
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
    await submit(admin, groupUrl + '/members', { email: 'reader@treeseed.local', role: 'publisher' });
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
      const positions = admin.getByRole('spinbutton');
      for (const [position, edition] of [checklist, original].entries()) {
        await positions.and(admin.locator(`[name="position-${edition}"]`)).fill(String(position + 1));
      }
      await admin.getByRole('button', { name: 'Preview release' }).click();
      await admin.getByRole('heading', { name: 'Preview · Operations handbook' }).waitFor();
      await captureMockup(admin, 'release-review');
    }
    const exact = await submit(admin, collection + '/publish', { review });
    assert.equal(await submit(admin, collection + '/publish', { review }), exact);
    assert.ok(exact);
    const releaseId = exact.split('/').at(-1)!;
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
    await visitor.goto('/');
    await captureMockup(visitor, 'library');
    await admin.goto('/work/account/notices?view=unread');
    await admin.getByText('Published · Operations handbook').waitFor();
    await admin.getByRole('button', { name: 'Mark read', exact: true }).click();
    await admin.goto('/work/account/notices?view=unread');
    await admin.getByText('No unread notices.').waitFor();
    await visitor.goto(exact);
    await captureMockup(visitor, 'collection-reader');
    await visitor.getByRole('link', { name: 'Related book' }).click();
    assert.match(visitor.url(), /#book-/);
    await visitor.locator('article').filter({ hasText: 'Original wording' }).waitFor();
    assert.match(await (await visitor.request.get(exact + '/download')).text(), /Original wording/);
    assert.doesNotMatch(await (await visitor.request.get(exact + '/download')).text(), /Updated wording/);
    await submit(admin, collection + '/withdraw', { release: exact.split('/').at(-1)! });
    assert.equal((await visitor.request.get(exact)).status(), 404);
    assert.equal((await visitor.request.get('/read/operations')).status(), 404);
    assert.equal((await visitor.request.get(exact + '/download')).status(), 404);
    assert.equal(await submit(admin, collection + '/publish', { review }), exact);
    assert.equal((await visitor.request.get(exact)).status(), 404);
  } finally {
    await browser.close();
  }
});
