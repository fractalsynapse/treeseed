import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { chromium, type Page } from 'playwright';
import { expect } from '@playwright/test';
import { captureMockup } from './mockup-capture.mts';
import { fixtureSql, holdBackupWorker, reviewing, show, showFormResult, withdrawFixtureRelease } from './state-fixture.mts';

const origin = process.env.TREESEED_ACCEPTANCE_ORIGIN;
const directory = process.env.TREESEED_TRANSFER_FIXTURES;
const stage = process.env.TREESEED_TRANSFER_STAGE ?? 'source';
const locator = '/work/transfers';
const restoredNotice = 'The first group export was checked against the second edition.';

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
      if (reviewing && stage === 'recovery') {
        await admin.goto(review);
        await admin.getByLabel('Restore mode').selectOption('recovery');
        await captureMockup(admin, 'restore-recovery-selected');
        await showFormResult(admin, locator, {
          action: 'confirm', mode: stage, review: new URL(review, origin).searchParams.get('review')!, sha256: 'incorrect-checksum',
        }, /checksum differs/, 'transfer-checksum-conflict', 409);
      }
      const receipt = await confirm(admin, review, stage);
      await admin.goto(receipt);
      await admin.getByRole('heading', { name: 'Restore complete' }).waitFor();
      await captureMockup(admin, 'restore-receipt');
      await admin.getByText(stage === 'test-copy' ? /Test copy restored/ : /Recovery restored/).waitFor();
      if (stage === 'recovery') await captureMockup(admin, 'restore-recovery-complete');
      assert.equal((await form(admin, locator, { action: 'confirm', mode: stage, review: new URL(review, origin).searchParams.get('review')!, sha256: data.backupDigest })), receipt);
      assert.equal(await (await admin.request.get(data.saved)).text(), await readFile(join(directory!, 'group.xml'), 'utf8'));
      assert.equal((await admin.request.get(data.withdrawn)).status(), 404);
      assert.equal((await admin.request.get('/read/restorable')).status(), 404);
      if (stage === 'recovery') {
        assert.equal(await (await admin.request.get(data.exact + '/download.xml')).text(), await readFile(join(directory!, 'public.xml'), 'utf8'));
        await admin.goto(data.exact);
        await expect(admin.getByText(restoredNotice, { exact: true })).toBeVisible();
        await expect(admin.getByText('The corrected release is unavailable.', { exact: true })).toBeVisible();
        const published = await (await admin.request.get('/api/v1/collections/restorable/releases/' + data.exact.split('/').at(-1))).json();
        assert.deepEqual(published.corrections.successor, { id: data.withdrawn.split('/').at(-1), available: false });
      } else {
        assert.equal((await admin.request.get(data.exact)).status(), 404);
        assert.equal((await admin.request.get(data.exact + '/download.xml')).status(), 404);
      }
      assert.equal(fixtureSql(`SELECT count(*) FROM publishing_release_dispositions d JOIN tree_collections c ON c.id=d.collection_id
        WHERE c.slug='restorable' AND d.applied_at IS NOT NULL AND d.creator_id IS NULL AND d.agent IS NULL`), '3');
      const participant = await browser.newPage({ baseURL: origin });
      if (stage === 'recovery') {
        await signIn(participant, 'reader');
        assert.equal((await participant.request.get(data.group)).status(), 200);
        assert.equal((await participant.request.get(data.saved)).status(), 200);
      } else {
        await participant.goto('/auth/sign-in');
        await participant.locator('#username').fill('reader');
        await participant.locator('#password').fill('audit-only-password');
        await participant.locator('#kc-login').click();
        await expect(participant.getByRole('heading', { name: /Only the installation administrator/ })).toBeVisible();
        assert.equal((await participant.request.get(data.group)).status(), 403);
      }
      await upload(admin, backup, 'backup.xml', '', '', 409);
      if (reviewing && stage === 'recovery') {
        await admin.goto(locator);
        await admin.getByLabel('Historical knowledge XML file').setInputFiles({ name: 'existing.xml', mimeType: 'application/xml', buffer: backup });
        await admin.getByRole('button', { name: 'Review restore' }).click();
        await admin.getByRole('heading', { level: 1, name: /empty TreeSeed installation|already contains/i }).waitFor();
        await captureMockup(admin, 'restore-destination-not-empty');
      }
      return;
    }

    const reader = await browser.newPage({ baseURL: origin });
    await signIn(reader, 'reader');
    await form(admin, '/work/groups', { name: 'Transfer editors' });
    await admin.goto('/work');
    const group = (await admin.getByRole('link', { name: 'Transfer editors' }).getAttribute('href'))!;
    const groupId = group.split('/').at(-1)!;
    await form(admin, group + '/members', { email: 'reader@treeseed.local', role: 'reader' });
    if (reviewing) {
      await show(admin, locator + '?group=' + groupId, 'Import and export', 'transfer-empty-group');
      await show(admin, locator, 'Import and export', 'backup-before-first-run');
      await show(admin, locator + '?latest=backup', 'Backup unavailable', 'backup-unavailable', 404);
      await showFormResult(admin, locator, { action: 'export', group: groupId }, /Select the exact editions/,
        'transfer-no-edition-selected', 422);
      const expiring = await upload(admin, Buffer.from('# Review fixture'), 'expiring.md', groupId, 'Expiring book');
      const id = new URL(expiring, origin).searchParams.get('review')!;
      assert.match(id, /^[\da-f-]{36}$/);
      fixtureSql(`UPDATE tree_transfer_reviews SET expires_at=now()-interval '1 second' WHERE id='${id}';`);
      await show(admin, expiring, /review expired/i, 'transfer-review-expired', 409);
    }
    const draft = await upload(admin, Buffer.from('# Original\n\nText & details'), 'original.md', groupId, 'Original book');
    if (process.env.TREESEED_MOCKUP_DIRECTORY) {
      await admin.goto(draft);
      await captureMockup(admin, 'import-markdown-review');
    }
    await confirm(admin, draft);
    await admin.goto(draft);
    const book = (await admin.getByRole('link', { name: 'Open imported book' }).getAttribute('href'))!;
    await captureMockup(admin, 'import-book-complete');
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
    await captureMockup(admin, 'export-snapshot');
    await admin.goto(locator + '?group=' + groupId);
    await captureMockup(admin, 'group-transfer');
    if (reviewing) {
      await show(reader, locator + '?group=' + groupId, 'Import and export', 'transfer-reader-export');
      await admin.getByLabel('XML or Markdown file').setInputFiles({ name: 'broken.xml', mimeType: 'application/xml', buffer: Buffer.from('<broken>') });
      await admin.getByRole('button', { name: 'Review import' }).click();
      await admin.getByRole('heading', { level: 1, name: /XML|file/i }).waitFor();
      await captureMockup(admin, 'transfer-invalid-xml');
    }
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
    const affected = exact.split('/').at(-1)!;
    const changePath = collection + '/releases/' + affected + '/change';
    async function confirmChange(input: Record<string, string>) {
      const review = await form(admin, changePath, input);
      await admin.goto(review);
      await form(admin, review, { decision: 'confirm', digest: await admin.locator('input[name=digest]').inputValue() });
      await admin.goto(review);
    }
    await confirmChange({ action: 'erratum', notice: restoredNotice, reason: 'Add publication context.' });
    const savedProposal = await admin.request.post(collection + '/proposal-data', {
      headers: { Origin: origin! }, data: { action: 'save', proposal: {
        revision: 0, base: { id: affected, withdrawn: false }, editions: [second],
      } },
    });
    assert.equal(savedProposal.status(), 200, await savedProposal.text());
    assert.equal((await savedProposal.json()).saved.revision, 1);
    await confirmChange({ action: 'successor', proposalRevision: '1', reason: 'Publish the corrected selection.' });
    const withdrawn = (await admin.getByRole('link', { name: 'Open the corrected release' }).getAttribute('href'))!;
    await withdrawFixtureRelease(admin, collection, withdrawn.split('/').at(-1)!);
    const publicXml = await (await admin.request.get(exact + '/download.xml')).body();
    assert.match(String(publicXml), /relation="related"/);
    const publicImport = await upload(admin, publicXml, 'release.xml', groupId);
    if (reviewing) {
      await show(admin, publicImport, 'Review import', 'import-collection-review');
    }
    await confirm(admin, publicImport);
    await admin.goto(publicImport);
    await captureMockup(admin, 'import-collection-complete');
    const imported = admin.getByRole('link', { name: 'Backup collection' });
    await imported.click();
    const orderedBooks = admin.getByRole('list', { name: 'Release order' }).getByRole('link');
    await expect(orderedBooks).toHaveText(['Linked book', 'Original book']);
    assert.equal((await admin.request.get(withdrawn + '/download.xml')).status(), 404);
    await form(admin, locator, { action: 'backup' });
    await expect.poll(async () => (await admin.request.get(locator + '?latest=backup', { maxRedirects: 0 })).status(), { timeout: 15_000 }).toBe(303);
    await admin.goto(locator);
    assert.equal(fixtureSql(`SELECT count(*) FROM knowledge_xml_backup_jobs j JOIN knowledge_xml_series s ON s.id=j.series_id
      JOIN knowledge_xml_snapshots x ON x.id=j.snapshot_id WHERE j.workspace_id='standalone' AND j.state='ready' AND s.profile='historical_knowledge'`), '1');
    await captureMockup(admin, 'backup-history');
    const download = (await admin.locator('a[href*="?download="]').first().getAttribute('href'))!;
    if (reviewing) {
      const id = new URL(download, origin).searchParams.get('download')!;
      await show(admin, locator + '/' + id + '/preview', 'Export snapshot', 'backup-snapshot-preview');
      await holdBackupWorker(async () => {
        await form(admin, locator, { action: 'backup' });
        await admin.goto(locator);
        await admin.getByText('Queued', { exact: true }).waitFor();
        await captureMockup(admin, 'backup-queued');
        fixtureSql("UPDATE knowledge_xml_backup_jobs SET state='creating' WHERE workspace_id='standalone' AND state='queued';");
        await admin.reload();
        await admin.getByText('Creating', { exact: true }).waitFor();
        await captureMockup(admin, 'backup-creating');
        fixtureSql("UPDATE knowledge_xml_backup_jobs SET state='failed',problem='{}' WHERE workspace_id='standalone' AND state='creating';");
        await admin.reload();
        await admin.getByText('Failed · Create a backup to retry').waitFor();
        await captureMockup(admin, 'backup-failed-earlier-retained');
        assert.equal((await admin.request.get(locator + '?latest=backup', { maxRedirects: 0 })).headers().location, download);
      });
      await form(admin, locator, { action: 'backup' });
      await expect.poll(async () => {
        const latest = await admin.request.get(locator + '?latest=backup', { maxRedirects: 0 });
        return latest.status() === 303 && latest.headers().location !== download;
      }, { timeout: 15_000 }).toBe(true);
      await show(admin, locator, 'Import and export', 'backup-retry-ready');
    }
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
