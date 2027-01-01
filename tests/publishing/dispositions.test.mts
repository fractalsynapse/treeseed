import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { expect } from '@playwright/test';
import { chromium, type Page } from 'playwright';
import { writeEvidenceLink } from '../../packages/knowledge/src/evidence-links.ts';
import type { DispositionInput, DispositionReceipt, ReleaseImpact } from '../../packages/publication/src/collection-disposition-contract.ts';
import { captureMockup } from './mockup-capture.mts';
import { fixtureSql, origin, submitAction } from './state-fixture.mts';

const provider = process.env.TREESEED_ACCEPTANCE_IDENTITY_ORIGIN;
const slug = 'harbor-garden-safety';
const notice = 'The north gate opens at 9 a.m. Use the eastern path until then.';
const privateReason = 'The caretaker’s incident report is on file.';
const originalText = 'Use the northern gate before dawn.';
const correctedText = 'Use the eastern path before 9 a.m.';
const sharedBytes = 'Read the trail and gate inspection checklist.';

type Review = { review: string; digest: string; path: string; status: string; impact: ReleaseImpact; receipt?: DispositionReceipt };

async function signIn(page: Page, user: string) {
  await page.goto('/auth/sign-in');
  await page.locator('#username').fill(user);
  await page.locator('#password').fill('audit-only-password');
  await page.locator('#kc-login').click();
  await page.waitForURL(origin + '/work');
}

async function connect(clientId: string) {
  const response = await fetch(new URL('/realms/treeseed/protocol/openid-connect/token', provider), {
    method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: 'audit-agent-only' }),
  });
  assert.equal(response.status, 200);
  const { access_token } = await response.json() as { access_token: string };
  const client = new Client({ name: 'release-change-audit', version: '1' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin), {
    requestInit: { headers: { Authorization: 'Bearer ' + access_token } },
  }));
  return client;
}

test('publish a notice and an exact successor, then withdraw only the release a publisher approved', { skip: !origin || !provider }, async () => {
  const browser = await chromium.launch();
  const [publisher, editor, visitor] = await Promise.all(Array.from({ length: 3 }, () => browser.newPage({ baseURL: origin })));
  const [robin, sparrow] = await Promise.all([connect('audit-robin'), connect('audit-sparrow')]);
  const log: object[] = [];
  async function call<T = Review>(tool: string, args: Record<string, unknown>, problem?: string, client = robin): Promise<T> {
    const reply = await client.callTool({ name: tool, arguments: args });
    log.push({ tool, args, response: reply.structuredContent });
    const result = reply.structuredContent as { ok: boolean; result: T; problem?: { code: string } };
    assert.equal(problem ? result.problem?.code : result.ok, problem ?? true, JSON.stringify(reply));
    return result.result;
  }

  try {
    await Promise.all([signIn(publisher, 'admin'), signIn(editor, 'reader')]);
    await submitAction(publisher, '/work/groups', { name: 'Harbor Garden editors' });
    await publisher.goto('/work');
    const group = (await publisher.getByRole('link', { name: 'Harbor Garden editors' }).getAttribute('href'))!;
    await submitAction(publisher, group + '/members', { email: 'reader@treeseed.local', role: 'editor' });
    const fileReply = await publisher.request.post(group + '/evidence', {
      headers: { Origin: origin! }, multipart: { payload: JSON.stringify({ type: 'file', title: 'Gate checklist', share: true }),
        file: { name: 'gate-checklist.txt', mimeType: 'text/plain', buffer: Buffer.from(sharedBytes) } },
    });
    assert.equal(fileReply.status(), 200, await fileReply.text());
    const { revision: file } = await fileReply.json() as { revision: string };
    const placement = writeEvidenceLink({ label: 'Gate checklist', id: randomUUID(), revision: file });

    async function edition(paragraph: string, book?: string, base?: string) {
      const result = await submitAction(publisher, '/work/books', {
        group: group.split('/').at(-1)!, title: 'Trail safety guide',
        markdown: ['## Enter the orchard', paragraph, placement, '## Close the path', 'Tell the caretaker if a gate is blocked.'].join('\n\n'),
        ...(book && base ? { book, base } : {}),
      });
      const path = result.headers().location!;
      await publisher.goto(path);
      return { book: path.split('/').at(-1)!, id: await publisher.locator('input[name=base]').inputValue() };
    }
    const book = await edition(originalText);
    const updated = await edition(correctedText, book.book, book.id);
    const collection = (await submitAction(publisher, '/work/collections', {
      group: group.split('/').at(-1)!, title: 'Harbor Garden safety notes', slug,
    })).headers().location!;
    const id = collection.split('/').at(-1)!;
    const preview = await submitAction(publisher, collection + '/preview', { editions: book.id }, 200);
    const originalReview = /name="review" value="([^"]+)"/.exec(await preview.text())?.[1];
    assert.ok(originalReview);
    const original = (await submitAction(publisher, collection + '/publish', { review: originalReview })).headers().location!;
    const release = original.split('/').at(-1)!;
    const exactApi = (releaseId: string) => '/api/v1/collections/' + slug + '/releases/' + releaseId;
    const exactResource = (releaseId: string) => 'treeseed://collections/' + slug + '/releases/' + releaseId;
    const originalMarkdown = await (await visitor.request.get(original + '/download')).body();
    const originalXml = await (await visitor.request.get(original + '/download.xml')).body();

    await publisher.goto(collection + '?tab=history');
    await publisher.getByRole('link', { name: 'Manage release' }).click();
    await expect(publisher.getByRole('heading', { name: 'What should readers see?' })).toBeVisible();
    await captureMockup(publisher, 'release-change-options');
    await publisher.getByRole('link', { name: 'Add a correction notice' }).click();
    await publisher.getByLabel('Reason').fill(privateReason);
    await publisher.getByLabel('Correction notice').fill(notice);
    await publisher.getByRole('button', { name: 'Review change' }).click();
    await expect(publisher.getByText(notice, { exact: true })).toBeVisible();
    await expect(publisher.getByText(privateReason, { exact: true })).toBeVisible();
    await captureMockup(publisher, 'release-correction-review');
    await publisher.getByRole('button', { name: 'Publish correction notice' }).click();
    await expect(publisher.getByText('Correction notice published.')).toBeVisible();
    await publisher.getByRole('link', { name: 'Read the public correction notice' }).click();
    await visitor.goto(original);
    await expect(visitor.getByText(notice, { exact: true })).toBeVisible();
    await expect(visitor.getByText(originalText, { exact: true })).toBeVisible();
    await expect(visitor.getByText(privateReason, { exact: true })).toHaveCount(0);
    await captureMockup(visitor, 'release-public-correction');
    assert.deepEqual(await (await visitor.request.get(original + '/download')).body(), originalMarkdown);
    assert.deepEqual(await (await visitor.request.get(original + '/download.xml')).body(), originalXml);
    const annotated = await (await visitor.request.get(exactApi(release))).json();
    assert.equal(annotated.corrections.errata[0].notice, notice);
    assert.doesNotMatch(JSON.stringify(annotated), /incident report/);
    assert.match(JSON.stringify(await robin.readResource({ uri: exactResource(release) })), /north gate opens/);

    await call('inspectReleaseImpact', { id, release }, 'scope_required');
    await editor.goto(collection);
    for (const name of ['Robin', 'Sparrow']) {
      await editor.getByRole('button', { name: 'Grant proposal access to ' + name }).click();
      await expect(editor.getByRole('button', { name: 'Revoke proposal access for ' + name })).toBeVisible();
    }

    const impact = await call<ReleaseImpact>('inspectReleaseImpact', { id, release });
    assert.equal(impact.current, true);
    assert.equal(impact.sharedFiles, 1);
    assert.deepEqual(impact.books.map(item => item.id), [book.id]);

    async function saveProposal(revision: number, note: string) {
      const result = await editor.request.post(collection + '/proposal-data', {
        headers: { Origin: origin! },
        data: { action: 'save', proposal: { revision, base: { id: release, withdrawn: false }, editions: [updated.id], note } },
      });
      assert.equal(result.status(), 200, await result.text());
      assert.equal((await result.json()).saved.revision, revision + 1);
    }
    const request = (releaseId: string, change: DispositionInput, key = randomUUID()) =>
      call('requestReleaseDisposition', { id, release: releaseId, change, request: key });
    const approve = (item: Review) => submitAction(publisher, item.path, { decision: 'approve', digest: item.digest });
    const status = (item: Review) => call('getReleaseDispositionStatus', { id, review: item.review });
    const apply = (item: Review, problem?: string) => call<DispositionReceipt>('applyReleaseDisposition',
      { id, review: item.review, digest: item.digest }, problem);

    const declined = await request(release, { action: 'erratum', reason: 'Check an early report.', notice: 'Unverified change.' });
    await submitAction(publisher, declined.path, { decision: 'decline', digest: declined.digest });
    assert.equal((await status(declined)).status, 'declined');
    await apply(declined, 'approval_required');
    await expect(visitor.getByText('Unverified change.')).toHaveCount(0);

    await saveProposal(0, 'Replace the early gate directions.');
    const key = randomUUID();
    const proposal = { action: 'successor', reason: privateReason, proposalRevision: 1 } as const;
    const first = await request(release, proposal, key);
    assert.equal((await request(release, proposal, key)).review, first.review);
    await call('requestReleaseDisposition', { id, release, change: { ...proposal, reason: 'Another reason.' }, request: key }, 'conflict');
    await call('getReleaseDispositionStatus', { id, review: first.review }, 'not_found', sparrow);
    await apply(first, 'approval_required');
    await submitAction(editor, first.path, { decision: 'approve', digest: first.digest }, 403);
    await submitAction(publisher, first.path, { decision: 'confirm', digest: first.digest }, 422);
    await submitAction(publisher, first.path, { decision: 'approve', digest: '0'.repeat(64) }, 409);
    await submitAction(publisher, collection + '/publish', { review: first.review }, 404);
    const continuation = await visitor.request.get(first.path, { maxRedirects: 0 });
    assert.equal(new URL(continuation.headers().location!, origin).searchParams.get('continue'), first.path);
    await publisher.goto(collection + '?tab=history');
    await publisher.getByRole('link', { name: 'Review Robin’s corrected release request' }).click();
    await expect(publisher.getByText(correctedText, { exact: true })).toBeVisible();
    await captureMockup(publisher, 'release-successor-approval');
    await publisher.getByRole('button', { name: 'Approve this exact change' }).click();
    await expect(publisher.getByText('Approved. The agent can apply this exact change.')).toBeVisible();
    assert.equal((await status(first)).status, 'approved');
    assert.equal((await visitor.request.get(exactApi(first.review))).status(), 404);
    await saveProposal(1, 'Replacement proposal updated before commit.');
    await apply(first, 'approval_binding_mismatch');
    assert.equal((await status(first)).status, 'stale');
    await publisher.reload();
    await expect(publisher.getByText('The release or its impact changed. Start a new review.')).toBeVisible();
    await captureMockup(publisher, 'release-stale-change');

    const ready = await request(release, { ...proposal, proposalRevision: 2 });
    await publisher.goto(ready.path);
    const previews = await Promise.all(['download', 'download.xml', 'media/' + file].map(async asset => {
      const path = ready.path + '/' + asset;
      const response = await publisher.request.get(path);
      assert.equal(response.status(), 200, path);
      assert.equal((await visitor.request.get(path)).status(), 403);
      return { asset, bytes: await response.body() };
    }));
    await approve(ready);
    const replacement = (await apply(ready)).successor!;
    assert.equal(replacement.id, ready.review);
    for (const { asset, bytes } of previews) {
      const publicFile = await visitor.request.get(replacement.path + '/' + asset);
      assert.equal(publicFile.status(), 200, asset);
      assert.deepEqual(await publicFile.body(), bytes, asset);
    }
    await visitor.goto(original);
    await expect(visitor.getByRole('link', { name: 'Read the corrected release' })).toHaveAttribute('href', replacement.path);
    await expect(visitor.getByText(originalText, { exact: true })).toBeVisible();
    await captureMockup(visitor, 'release-public-successor-link');
    await visitor.getByRole('link', { name: 'Read the corrected release' }).click();
    await expect(visitor.getByText(correctedText, { exact: true })).toBeVisible();
    await visitor.goto('/read/' + slug);
    await expect(visitor.getByText(correctedText, { exact: true })).toBeVisible();
    assert.equal((await call<ReleaseImpact>('inspectReleaseImpact', { id, release })).canSupersede, false);

    const permissionChanged = await request(replacement.id, { action: 'withdraw', reason: privateReason });
    await submitAction(publisher, group + '/members', { email: 'reader@treeseed.local', role: 'publisher' });
    await submitAction(editor, permissionChanged.path, { decision: 'approve', digest: permissionChanged.digest });
    await submitAction(publisher, group + '/members', { email: 'reader@treeseed.local', role: 'editor' });
    await apply(permissionChanged, 'approval_binding_mismatch');
    assert.equal((await status(permissionChanged)).status, 'stale');

    const expired = await request(replacement.id, { action: 'withdraw', reason: privateReason });
    await approve(expired);
    fixtureSql(`UPDATE publishing_release_dispositions SET expires_at=now()-interval '1 second' WHERE id='${expired.review}'`);
    await apply(expired, 'approval_binding_mismatch');
    assert.equal((await status(expired)).status, 'expired');

    const withdrawal = await request(replacement.id, { action: 'withdraw', reason: privateReason });
    await publisher.goto(withdrawal.path);
    await expect(publisher.getByText('The collection’s current link will close and the collection will leave public search.')).toBeVisible();
    await expect(publisher.getByText('1 other release stays readable', { exact: false })).toBeVisible();
    await captureMockup(publisher, 'release-withdrawal-approval');
    await apply(withdrawal, 'approval_required');
    await approve(withdrawal);
    await apply({ ...withdrawal, digest: '0'.repeat(64) }, 'approval_binding_mismatch');
    const [result, replay] = await Promise.all([apply(withdrawal), apply(withdrawal)]);
    assert.deepEqual(replay, result);
    assert.deepEqual(result, { action: 'withdraw', release: replacement.id, available: false });
    assert.equal((await status(withdrawal)).status, 'applied');
    assert.equal(fixtureSql(`SELECT count(*) FROM publication_audit WHERE publication_id='${replacement.id}' AND operation='withdrawn'`), '1');
    await publisher.goto(withdrawal.path);
    await expect(publisher.getByText('Release withdrawn.')).toBeVisible();
    await captureMockup(publisher, 'release-withdrawal-receipt');

    for (const path of [replacement.path, replacement.path + '/download', replacement.path + '/download.xml',
      replacement.path + '/media/' + file, exactApi(replacement.id), '/read/' + slug]) {
      assert.equal((await visitor.request.get(path)).status(), 404, path);
    }
    await assert.rejects(robin.readResource({ uri: exactResource(replacement.id) }), /not found|unavailable/i);
    const found = await (await visitor.request.get('/api/v1/collections')).json();
    assert.doesNotMatch(JSON.stringify(found), new RegExp(slug));
    await visitor.goto(original);
    await expect(visitor.getByText('The corrected release is unavailable.')).toBeVisible();
    await expect(visitor.getByRole('link', { name: 'Read the corrected release' })).toHaveCount(0);
    assert.equal((await visitor.request.get(original + '/media/' + file)).status(), 200);
    assert.equal((await call<ReleaseImpact>('inspectReleaseImpact', { id, release: replacement.id })).available, false);
    assert.deepEqual(await (await visitor.request.get(original + '/download')).body(), originalMarkdown);
    await visitor.goto(replacement.path);
    await captureMockup(visitor, 'release-public-withdrawn');

    await editor.goto(collection);
    await editor.getByRole('button', { name: 'Revoke proposal access for Robin' }).click();
    await expect(editor.getByRole('button', { name: 'Grant proposal access to Robin' })).toBeVisible();
    await apply(withdrawal, 'grant_revoked');
  } finally {
    const evidence = process.env.TREESEED_MOCKUP_DIRECTORY;
    if (evidence) await writeFile(join(evidence, 'release-changes-mcp.json'), JSON.stringify(log, null, 2) + '\n');
    await Promise.all([robin.close(), sparrow.close(), browser.close()]);
  }
});
