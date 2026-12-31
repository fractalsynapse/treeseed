import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { expect } from '@playwright/test';
import { chromium, type Page } from 'playwright';
import { writeEvidenceLink } from '../../packages/knowledge/src/evidence-links.ts';
import type { ReleaseApprovalStatus, ReleaseArtifact, ReleaseReceipt } from '../../packages/publication/src/collection-release-contract.ts';
import { captureMockup } from './mockup-capture.mts';
import { fixtureSql, origin, submitAction } from './state-fixture.mts';

const provider = process.env.TREESEED_ACCEPTANCE_IDENTITY_ORIGIN;
const title = 'Harbor Garden field notes';
const fileName = 'inspection-checklist.txt';
const shared = 'Record the gravel condition before reopening the eastern path.';
const hidden = 'Internal volunteer contact numbers do not belong in the release.';
const hiddenCaption = 'Internal coordinator list for the gate crew';
const publicExcerpt = 'The trail is reopened only after a walk-through.';
const privateExcerpt = 'Staff observations are retained in the private log.';
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

type Stage = { preview: string; digest: string; path: string; expiresAt: string; status: ReleaseApprovalStatus;
  editions: { id: string; title: string; number: number }[]; artifacts: ReleaseArtifact[]; release?: ReleaseReceipt };

async function signIn(page: Page, user: string, path = '/auth/sign-in', after = '/work') {
  await page.goto(path);
  await page.locator('#username').fill(user);
  await page.locator('#password').fill('audit-only-password');
  await page.locator('#kc-login').click();
  await page.waitForURL(origin! + after);
}

async function agent(clientId: string) {
  const response = await fetch(new URL('/realms/treeseed/protocol/openid-connect/token', provider), {
    method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: 'audit-agent-only' }),
  });
  assert.equal(response.status, 200);
  const { access_token } = await response.json() as { access_token: string };
  const client = new Client({ name: 'release-approval-audit', version: '1' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin), {
    requestInit: { headers: { Authorization: 'Bearer ' + access_token } },
  }));
  return client;
}

test('publish the reviewed public snapshot only after the named agent receives exact human approval', { skip: !origin || !provider }, async () => {
  const browser = await chromium.launch();
  const [publisher, editor, reader, visitor] = await Promise.all(Array.from({ length: 4 }, () => browser.newPage({ baseURL: origin })));
  for (const page of [publisher, editor, reader, visitor]) page.setDefaultTimeout(8500);
  const [robin, sparrow] = await Promise.all([agent('audit-robin'), agent('audit-sparrow')]);
  const trace: { tool: string; input: object; result: unknown }[] = [];
  async function call<T = Stage>(tool: string, args: Record<string, unknown>, problem?: string, client = robin) {
    const reply = await client.callTool({ name: tool, arguments: args });
    trace.push({ tool, input: args, result: reply.structuredContent });
    const result = reply.structuredContent as { ok: boolean; result: T; problem?: { code: string } };
    if (problem) { assert.equal(result.problem?.code, problem, JSON.stringify(reply)); return; }
    assert.equal(result.ok, true, JSON.stringify(reply));
    return result.result;
  }

  try {
    await Promise.all([signIn(publisher, 'admin'), signIn(editor, 'reader'), signIn(reader, 'account')]);
    await submitAction(publisher, '/work/groups', { name: 'Harbor Garden editors' });
    await publisher.goto('/work');
    const groupPath = (await publisher.getByRole('link', { name: 'Harbor Garden editors' }).getAttribute('href'))!;
    const group = groupPath.split('/').at(-1)!;
    await submitAction(publisher, groupPath + '/members', { email: 'reader@treeseed.local', role: 'editor' });
    await submitAction(publisher, groupPath + '/members', { email: 'account@treeseed.local', role: 'reader' });

    async function evidence(payload: object, file?: { name: string; mimeType: string; buffer: Buffer }) {
      const response = await publisher.request.post(groupPath + '/evidence', {
        headers: { Origin: origin! }, multipart: { payload: JSON.stringify(payload), ...(file && { file }) },
      });
      assert.equal(response.status(), 200, await response.text());
      return response.json() as Promise<{ id: string; revision: string }>;
    }
    const publicFile = await evidence({ type: 'file', title: 'Inspection checklist', share: true },
      { name: fileName, mimeType: 'text/plain', buffer: Buffer.from(shared) });
    const privateFile = await evidence({ type: 'file', title: 'Volunteer roster' },
      { name: 'volunteers.txt', mimeType: 'text/plain', buffer: Buffer.from(hidden) });
    const source = await evidence({ type: 'source', sourceKind: 'website', title: 'Garden safety handbook',
      attribution: 'Harbor Garden', original: 'https://example.org/field-guide' });
    const publicPassage = await evidence({ type: 'passage', source: source.id, location: 'Trail inspections', excerpt: publicExcerpt, publicExcerpt: true });
    const privatePassage = await evidence({ type: 'passage', source: source.id, location: 'Staff observations', excerpt: privateExcerpt });
    const placement = (id: string, label: string, more: { sourceRevision?: string; caption?: string } = {}) =>
      writeEvidenceLink({ id: randomUUID(), revision: id, label, ...more });
    const draft = [
      '## Prepare for the inspection',
      'Meet the other volunteers at the eastern gate. Take a copy of the checklist and agree on where to meet at the end of the walk.',
      placement(publicFile.revision, 'Inspection checklist'),
      placement(privateFile.revision, 'Volunteer roster', { caption: hiddenCaption }),
      '## Walk the orchard loop',
      'Inspect both the upper and lower paths. Where water collects, record how deep it is and what route readers should follow instead.',
      placement(publicPassage.revision, 'Trail rules', { sourceRevision: source.revision }),
      '## Write the handoff',
      'Write down whether the gate is open and who should check the route after the next storm.',
      placement(privatePassage.revision, 'Staff notes', { sourceRevision: source.revision }),
    ].join('\n\n');
    const made = await submitAction(publisher, '/work/books', { group, title: 'Trail inspection guide', markdown: draft });
    await publisher.goto(made.headers().location!);
    const edition = await publisher.locator('input[name="base"]').inputValue();
    const collection = (await submitAction(publisher, '/work/collections', { group, title, slug: 'harbor-garden-notes' })).headers().location!;
    const id = collection.split('/').at(-1)!;
    async function change(action: string, data: object) {
      const reply = await editor.request.post(collection + '/proposal-data', { headers: { Origin: origin! }, data: { action, ...data } });
      assert.equal(reply.status(), 200, await reply.text());
      return reply.json();
    }
    const initial = { revision: 0, base: null, editions: [edition] };
    assert.equal((await change('save', { proposal: initial })).saved.revision, 1);

    await publisher.goto(collection);
    await expect(publisher.getByRole('button', { name: 'Preview release' })).toBeEnabled();
    await publisher.getByRole('button', { name: 'Preview release' }).click();
    await expect(publisher.getByRole('heading', { name: 'Preview · ' + title })).toBeVisible();
    await expect(publisher.getByText(publicExcerpt)).toBeVisible();
    await expect(publisher.getByText(privateExcerpt)).toHaveCount(0);
    await expect(publisher.getByRole('link', { name: 'Volunteer roster', exact: true })).toHaveCount(0);
    await expect(publisher.getByText(hiddenCaption, { exact: true })).toHaveCount(0);
    const firstHuman = await publisher.locator('input[name="review"]').inputValue();
    const mdHref = (await publisher.getByRole('link', { name: 'Download Markdown', exact: true }).getAttribute('href'))!;
    const xmlHref = (await publisher.getByRole('link', { name: 'Download XML', exact: true }).getAttribute('href'))!;
    assert.equal((await visitor.request.get(mdHref)).status(), 403);
    assert.equal((await reader.request.get(xmlHref)).status(), 403);
    const humanText = await (await publisher.request.get(mdHref)).text();
    assert.doesNotMatch(humanText, new RegExp(hiddenCaption + '|' + privateFile.revision));
    await captureMockup(publisher, 'release-public-preview');

    const prepare = { id, revision: 1, request: randomUUID() };
    await call('stageReleasePreview', prepare, 'scope_required');
    const Robin = editor.getByRole('button', { name: 'Grant proposal access to Robin' });
    await editor.goto(collection);
    await Robin.click();
    await expect(editor.getByRole('button', { name: 'Revoke proposal access for Robin' })).toBeVisible();
    await editor.getByRole('button', { name: 'Grant proposal access to Sparrow' }).click();
    await expect(editor.getByRole('button', { name: 'Revoke proposal access for Sparrow' })).toBeVisible();
    const first = (await call('stageReleasePreview', prepare))!;
    assert.equal(first.status, 'staged');
    assert.equal((await call('stageReleasePreview', prepare))?.preview, first.preview);
    await call('stageReleasePreview', { ...prepare, revision: 2 }, 'conflict');
    const firstRequest = { id, review: first.preview, digest: first.digest };
    await call('getApprovalStatus', { id, review: first.preview }, 'not_found', sparrow);
    await call('publishApprovedRelease', firstRequest, 'approval_required');
    assert.equal((await publisher.request.get(first.path)).status(), 404);
    const linkBeforeSignIn = await visitor.request.get(first.path, { maxRedirects: 0 });
    assert.equal(new URL(linkBeforeSignIn.headers().location!, origin).searchParams.get('continue'), first.path);
    assert.equal((await call('requestReleaseApproval', firstRequest))?.status, 'pending');
    await publisher.goto(collection);
    await publisher.getByRole('link', { name: 'Review Robin’s publish request' }).click();
    await expect(publisher.getByRole('heading', { name: 'Release approval · ' + title })).toBeVisible();
    await expect(publisher.getByText(publicExcerpt)).toBeVisible();
    await captureMockup(publisher, 'release-human-approval-request');
    await submitAction(reader, first.path, { decision: 'approve', digest: first.digest }, 403);
    await submitAction(publisher, first.path, { decision: 'approve', digest: 'a'.repeat(64) }, 409);
    await publisher.getByRole('button', { name: 'Approve this exact release' }).click();
    await expect(publisher.getByText('Approved. The agent can publish this exact release.')).toBeVisible();
    assert.equal((await call('getApprovalStatus', { id, review: first.preview }))?.status, 'approved');
    await submitAction(publisher, collection + '/publish', { review: first.preview, digest: first.digest }, 404);
    await call('publishApprovedRelease', { ...firstRequest, digest: 'b'.repeat(64) }, 'approval_binding_mismatch');

    assert.equal((await change('save', { proposal: { ...initial, revision: 1, note: 'Check the new candidate' } })).saved.revision, 2);
    await call('publishApprovedRelease', firstRequest, 'approval_binding_mismatch');
    assert.equal((await call('getApprovalStatus', { id, review: first.preview }))?.status, 'stale');
    await publisher.reload();
    await expect(publisher.getByText('The collection changed. Stage a fresh preview to continue.')).toBeVisible();
    await captureMockup(publisher, 'release-stale-approval');

    async function requestApproval() {
      const staged = (await call('stageReleasePreview', { ...prepare, revision: 2, request: randomUUID() }))!;
      const input = { id, review: staged.preview, digest: staged.digest };
      assert.equal((await call('requestReleaseApproval', input))?.status, 'pending');
      return { staged, input };
    }
    const declined = await requestApproval();
    await submitAction(publisher, declined.staged.path, { decision: 'decline', digest: declined.staged.digest });
    assert.equal((await call('getApprovalStatus', { id, review: declined.staged.preview }))?.status, 'declined');
    await call('publishApprovedRelease', declined.input, 'approval_required');

    const expired = await requestApproval();
    await submitAction(publisher, expired.staged.path, { decision: 'approve', digest: expired.staged.digest });
    fixtureSql(`UPDATE publication_previews SET expires_at=now()-interval '1 second' WHERE id='${expired.staged.preview}'`);
    assert.equal((await call('getApprovalStatus', { id, review: expired.staged.preview }))?.status, 'expired');
    await call('publishApprovedRelease', expired.input, 'approval_binding_mismatch');

    const changedFile = await requestApproval();
    await submitAction(publisher, changedFile.staged.path, { decision: 'approve', digest: changedFile.staged.digest });
    fixtureSql(`UPDATE publishing_evidence_revisions SET bytes=decode('${Buffer.from('Fixture altered for validation').toString('hex')}','hex') WHERE id='${publicFile.revision}'`);
    await call('publishApprovedRelease', changedFile.input, 'approval_binding_mismatch');
    fixtureSql(`UPDATE publishing_evidence_revisions SET bytes=decode('${Buffer.from(shared).toString('hex')}','hex') WHERE id='${publicFile.revision}'`);

    const formerPublisher = await requestApproval();
    await submitAction(publisher, groupPath + '/members', { email: 'account@treeseed.local', role: 'publisher' });
    await submitAction(reader, formerPublisher.staged.path, { decision: 'approve', digest: formerPublisher.staged.digest });
    await submitAction(publisher, groupPath + '/members', { email: 'account@treeseed.local', role: 'reader' });
    await call('publishApprovedRelease', formerPublisher.input, 'approval_binding_mismatch');

    const ready = await requestApproval();
    await publisher.goto(ready.staged.path);
    await publisher.getByRole('button', { name: 'Approve this exact release' }).click();
    await expect(publisher.getByText('Approved. The agent can publish this exact release.')).toBeVisible();
    await captureMockup(publisher, 'release-agent-approved');
    const previewText = await publisher.locator('.release-book').innerText();
    const previewMd = await (await publisher.request.get(ready.staged.path + '/download')).body();
    const previewXml = await (await publisher.request.get(ready.staged.path + '/download.xml')).body();
    const fileLink = (await publisher.getByRole('link', { name: 'Inspection checklist', exact: true }).getAttribute('href'))!;
    const inspected = await publisher.request.get(fileLink);
    assert.equal(await inspected.text(), shared);
    assert.equal((await visitor.request.get(fileLink)).status(), 403);
    assert.equal((await publisher.request.get(ready.staged.path + '/media/' + privateFile.revision)).status(), 404);
    for (const artifact of ready.staged.artifacts) assert.equal((await visitor.request.get(artifact.path)).status(), 404);
    assert.equal((await visitor.request.get('/read/harbor-garden-notes')).status(), 404);
    const [published, replay] = await Promise.all([call<ReleaseReceipt>('publishApprovedRelease', ready.input), call<ReleaseReceipt>('publishApprovedRelease', ready.input)]);
    assert.ok(published);
    assert.deepEqual(replay, published);
    fixtureSql(`UPDATE publication_previews SET expires_at=now()-interval '1 second' WHERE id='${ready.staged.preview}'`);
    assert.deepEqual(await call('publishApprovedRelease', ready.input), published);
    assert.equal(fixtureSql(`SELECT count(*) FROM publication_audit WHERE publication_id='${published.id}' AND operation='published'`), '1');
    await submitAction(publisher, collection + '/publish', { review: firstHuman }, 409);
    const verification = await call<{ release: ReleaseReceipt; artifacts: ReleaseArtifact[]; current: boolean }>('verifyPublishedArtifacts', { id, review: ready.staged.preview });
    assert.equal(verification?.current, true);
    assert.deepEqual(verification?.artifacts, ready.staged.artifacts);
    for (const item of verification!.artifacts) {
      const response = await visitor.request.get(item.path);
      const bytes = await response.body();
      assert.equal(response.status(), 200);
      assert.equal(bytes.byteLength, item.bytes);
      assert.equal(sha256(bytes), item.sha256);
    }
    assert.deepEqual(await (await visitor.request.get(published.path + '/download')).body(), previewMd);
    assert.deepEqual(await (await visitor.request.get(published.path + '/download.xml')).body(), previewXml);
    await visitor.goto(published.path);
    assert.equal(await visitor.locator('.release-book').innerText(), previewText);
    await captureMockup(visitor, 'release-published-exact');
    const readback = await robin.readResource({ uri: 'treeseed://collections/' + published.slug + '/releases/' + published.id });
    const text = 'text' in readback.contents[0]! ? readback.contents[0]!.text : '';
    assert.match(text, /Trail inspection guide/);
    for (const secret of [hidden, hiddenCaption, privateExcerpt, privateFile.revision]) assert.ok(!text.includes(secret));
    await change('revoke', { agent: (await editor.request.get(collection + '/proposal-data?setup=1').then(result => result.json()))
      .agents.find((item: { name: string }) => item.name === 'Robin').subject });
    await call('publishApprovedRelease', ready.input, 'grant_revoked');
    assert.equal((await visitor.request.get(published.path)).status(), 200);
  } finally {
    const directory = process.env.TREESEED_MOCKUP_DIRECTORY;
    if (directory) {
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, 'release-mcp.json'), JSON.stringify(trace, null, 2));
    }
    await Promise.all([robin.close(), sparrow.close(), browser.close()]);
  }
});
