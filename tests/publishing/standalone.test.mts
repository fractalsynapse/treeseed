import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, type Page } from 'playwright';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { publishingClient } from '../../apps/api/src/client.ts';

const origin = process.env.TREESEED_ACCEPTANCE_ORIGIN;

test('a group publishes exact linked editions and withdraws their public release', { skip: !origin }, async () => {
  const browser = await chromium.launch();
  try {
    async function signIn(user: string) {
      const page = await browser.newPage({ baseURL: origin });
      await page.goto('/auth/sign-in');
      await page.locator('#username').fill(user);
      await page.locator('#password').fill('audit-only-password');
      await page.locator('#kc-login').click();
      await page.waitForURL(origin + '/work');
      return page;
    }

    async function submit(page: Page, path: string, form: Record<string, string>, status = 303) {
      const response = await page.request.post(path, { form, headers: { Origin: origin! }, maxRedirects: 0 });
      assert.equal(response.status(), status, path + ' ' + await response.text());
      return response.headers().location;
    }

    const admin = await signIn('admin');
    const reader = await signIn('reader');
    await submit(admin, '/work/groups', { name: 'Editors' });
    await admin.goto('/work');
    assert.match(await admin.getByRole('link', { name: 'Account', exact: true }).getAttribute('href') ?? '', /\/realms\/treeseed\/account\/$/);
    const groupUrl = await admin.getByRole('link', { name: 'Editors' }).getAttribute('href');
    assert.ok(groupUrl);
    const group = groupUrl.split('/').at(-1)!;
    assert.equal((await reader.request.get(groupUrl)).status(), 404);
    await submit(admin, groupUrl + '/members', { email: 'reader@treeseed.local', role: 'reader' });
    assert.equal((await reader.request.get(groupUrl)).status(), 200);
    await submit(reader, '/work/books', { group, title: 'Denied', markdown: '# Denied' }, 403);

    const book = await submit(admin, '/work/books', { group, title: 'Handbook', markdown: '# Welcome\n\nOriginal wording' });
    await admin.goto(book!);
    const original = await admin.locator('input[name=base]').inputValue();
    const secondBook = await submit(admin, '/work/books', { group, title: 'Checklist', markdown: '# Checklist\n\nReview the handbook.', related: original });
    await admin.goto(secondBook!);
    const checklist = await admin.locator('input[name=base]').inputValue();
    const collection = await submit(admin, '/work/collections', { group, title: 'Operations handbook', slug: 'operations' });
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
    await visitor.goto(exact);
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
