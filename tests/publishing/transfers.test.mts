import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { chromium, type Page } from 'playwright';
import { expect } from '@playwright/test';
import { captureMockup } from './mockup-capture.mts';

const origin = process.env.TREESEED_ACCEPTANCE_ORIGIN;
const directory = process.env.TREESEED_TRANSFER_FIXTURES;
const stage = process.env.TREESEED_TRANSFER_STAGE ?? 'source';
const locator = '/work/transfers';

async function signIn(page: Page, username: string) {
  await page.goto('/auth/sign-in');
  await page.locator('#username').fill(username);
  await page.locator('#password').fill(username === 'reader' && stage === 'source' ? 'audit-only-replacement-password' : 'audit-only-password');
  await page.locator('#kc-login').click();
  await page.waitForURL(origin + '/work');
}

async function form(page: Page, path: string, input: Record<string, string>, status = 303) {
  const response = await page.request.post(path, { form: input, headers: { Origin: origin! }, maxRedirects: 0 });
  assert.equal(response.status(), status, `${path}: ${await response.text()}`);
  return response.headers().location!;
}

async function upload(page: Page, file: Buffer, name: string, group = '', title = '', status = 303) {
  const response = await page.request.post(locator, { multipart: { action: 'review', group, title,
    file: { name, mimeType: name.endsWith('.xml') ? 'application/xml' : 'text/markdown', buffer: file } },
    headers: { Origin: origin! }, maxRedirects: 0 });
  assert.equal(response.status(), status, await response.text());
  return response.headers().location!;
}

async function confirm(page: Page, url: string, mode = '', status = 303, checksum?: string) {
  await page.goto(url);
  if (mode && !checksum) await captureMockup(page, 'restore-review');
  return form(page, locator, { action: 'confirm', mode,
    review: await page.locator('input[name=review]').inputValue(),
    sha256: checksum ?? await page.locator('input[name=sha256]').inputValue(),
  }, status);
}

test('publishing XML import, export, backup and transactional restore', { skip: !directory || !origin }, async () => {
  const browser = await chromium.launch();
  try {
    const admin = await browser.newPage({ baseURL: origin });
    await signIn(admin, 'admin');
    if (stage !== 'source') {
      const data = JSON.parse(await readFile(join(directory!, 'expected.json'), 'utf8'));
      const backup = await readFile(join(directory!, 'backup.xml'));
      const corrupt = Buffer.from(backup.toString().replace(/(<knowledge [^>]*>)/, '$1<invalid/>'));
      await upload(admin, corrupt, 'corrupt.xml', '', '', 422);
      const review = await upload(admin, backup, 'backup.xml');
      await confirm(admin, review, stage, 409, 'incorrect-checksum');
      const receipt = await confirm(admin, review, stage);
      await admin.goto(receipt);
      await admin.getByRole('heading', { name: 'Restore complete' }).waitFor();
      await captureMockup(admin, 'restore-receipt');
      await admin.getByText(stage === 'test-copy' ? /Test copy restored/ : /Recovery restored/).waitFor();
      assert.equal((await form(admin, locator, { action: 'confirm', mode: stage, review: new URL(review, origin).searchParams.get('review')!, sha256: data.backupDigest })), receipt);
      assert.equal(await (await admin.request.get(data.exact + '/download.xml')).text(), await readFile(join(directory!, 'public.xml'), 'utf8'));
      assert.equal(await (await admin.request.get(data.saved)).text(), await readFile(join(directory!, 'group.xml'), 'utf8'));
      assert.equal((await admin.request.get(data.withdrawn)).status(), 404);
      assert.equal((await admin.request.get('/read/restorable')).status(), 404);
      const participant = await browser.newPage({ baseURL: origin });
      await signIn(participant, 'reader');
      assert.equal((await participant.request.get(data.group)).status(), 200);
      assert.equal((await participant.request.get(data.saved)).status(), 200);
      await upload(admin, backup, 'backup.xml', '', '', 409);
      return;
    }

    const reader = await browser.newPage({ baseURL: origin });
    await signIn(reader, 'reader');
    await form(admin, '/work/groups', { name: 'Transfer editors' });
    await admin.goto('/work');
    const group = (await admin.getByRole('link', { name: 'Transfer editors' }).getAttribute('href'))!;
    const groupId = group.split('/').at(-1)!;
    await form(admin, group + '/members', { email: 'reader@treeseed.local', role: 'reader' });
    const draft = await upload(admin, Buffer.from('# Original\n\nText & details'), 'original.md', groupId, 'Original book');
    await confirm(admin, draft);
    await admin.goto(draft);
    const book = (await admin.getByRole('link', { name: 'Open imported book' }).getAttribute('href'))!;
    await admin.goto(book);
    const first = await admin.locator('input[name=base]').inputValue();
    const related = await form(admin, '/work/books', { title: 'Linked book', group: groupId, markdown: '# Related', related: first });
    await admin.goto(related);
    const second = await admin.locator('input[name=base]').inputValue();
    const saved = await form(admin, locator, { action: 'export', group: groupId, edition: first });
    const groupXml = await (await admin.request.get(saved)).body();
    await admin.goto('/work/transfers/' + new URL(saved, origin).searchParams.get('download') + '/preview');
    await admin.getByRole('heading', { name: 'Export snapshot' }).waitFor();
    await admin.getByRole('link', { name: 'Download this snapshot' }).waitFor();
    await admin.goto(locator + '?group=' + groupId);
    await captureMockup(admin, 'group-transfer');
    const copy = await upload(admin, groupXml, 'edition.xml', groupId);
    await admin.goto(copy);
    await captureMockup(admin, 'import-review');
    await confirm(admin, copy);
    assert.equal((await reader.request.get(saved)).status(), 200);
    await upload(reader, groupXml, 'edition.xml', groupId, '', 403);
    await form(reader, locator, { action: 'backup' }, 403);

    const collection = await form(admin, '/work/collections', { group: groupId, title: 'Backup collection', slug: 'restorable' });
    async function publish(editions: string) {
      const reply = await admin.request.post(collection + '/preview', { form: { editions }, headers: { Origin: origin! } });
      assert.equal(reply.status(), 200);
      const review = /name="review" value="([^"]+)"/.exec(await reply.text())?.[1];
      assert.ok(review);
      return form(admin, collection + '/publish', { review });
    }
    const exact = await publish([second, first].join(','));
    const withdrawn = await publish(second);
    await form(admin, collection + '/withdraw', { release: withdrawn.split('/').at(-1)! });
    const publicXml = await (await admin.request.get(exact + '/download.xml')).body();
    assert.match(String(publicXml), /relation="related"/);
    const publicImport = await upload(admin, publicXml, 'release.xml', groupId);
    await confirm(admin, publicImport);
    await admin.goto(publicImport);
    const imported = admin.getByRole('link', { name: 'Backup collection' });
    await imported.click();
    const positions = await admin.getByRole('spinbutton').evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value));
    assert.deepEqual(positions.filter(Boolean).sort(), ['1', '2']);
    assert.equal((await admin.request.get(withdrawn + '/download.xml')).status(), 404);
    await form(admin, locator, { action: 'backup' });
    await expect.poll(async () => (await admin.request.get(locator + '?latest=backup', { maxRedirects: 0 })).status(), { timeout: 15_000 }).toBe(303);
    await admin.goto(locator);
    await captureMockup(admin, 'backup-history');
    const download = (await admin.locator('a[href*="?download="]').first().getAttribute('href'))!;
    assert.equal((await reader.request.get(download)).status(), 403);
    const response = await admin.request.get(download);
    assert.equal(response.status(), 200);
    const backup = await response.body();
    assert.doesNotMatch(String(backup), /browser_sessions|oidc_handoffs|credential_digest/);
    await writeFile(join(directory!, 'backup.xml'), backup);
    await writeFile(join(directory!, 'public.xml'), publicXml);
    await writeFile(join(directory!, 'group.xml'), groupXml);
    await writeFile(join(directory!, 'expected.json'), JSON.stringify({ group, saved, exact, withdrawn,
      backupDigest: JSON.parse(response.headers().etag!) }));
  } finally {
    await browser.close();
  }
});
