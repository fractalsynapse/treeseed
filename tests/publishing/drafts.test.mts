import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { expect } from '@playwright/test';
import { chromium, type Page } from 'playwright';
import type { BookDraft, DraftEdition } from '../../packages/knowledge/src/publishing-drafts.ts';
import { captureMockup } from './mockup-capture.mts';
import { origin, submitAction } from './state-fixture.mts';

const provider = process.env.TREESEED_ACCEPTANCE_IDENTITY_ORIGIN;
const preview = (id: string, revision: number) => '/work/drafts/' + id + '/preview?revision=' + revision;

async function signIn(page: Page, user: string) {
  await page.goto('/auth/sign-in');
  await page.locator('#username').fill(user);
  await page.locator('#password').fill('audit-only-password');
  await page.locator('#kc-login').click();
  await page.waitForURL(origin + '/work');
}

async function agent(clientId: string) {
  const response = await fetch(new URL('/realms/treeseed/protocol/openid-connect/token', provider), {
    method: 'POST', body: new URLSearchParams({
      grant_type: 'client_credentials', client_id: clientId, client_secret: 'audit-agent-only',
    }),
  });
  assert.equal(response.status, 200);
  const { access_token } = await response.json() as { access_token: string };
  const client = new Client({ name: 'draft-flow-audit', version: '1' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin), {
    requestInit: { headers: { Authorization: 'Bearer ' + access_token } },
  }));
  return client;
}

const firstSection = 'Read the route';
const firstText = 'Start at the gate and note which path remains accessible after rain. The low corner beside the willow can stay wet for a day after the gravel has dried. When you reach the first fork, stop at the noticeboard and check the marked route before leading visitors any farther. Take the short loop if you are walking with someone who needs a firm surface or a place to rest. In the field notebook, record the route you took, how long the walk lasted, and the point where you turned back. The next team can then compare the same stretch of path under different weather conditions.';
const secondText = 'Walk the northern loop every Monday before checking the rain gauge. Record the surface, any standing water, and when the path next needs attention.';
const privateNote = 'Ask the supervisor about the unsettled access plan.';
const code = '\n\n```json\n{"trail":"north","minutes":20}\n```';
type Trace = { tool: string; input: object; result: unknown };

test('private outline, section writing, exact save, stale recovery, and sponsored draft MCP', { skip: !origin || !provider }, async () => {
  const browser = await chromium.launch();
  const admin = await browser.newPage({ baseURL: origin });
  const owner = await browser.newPage({ baseURL: origin });
  const reader = await browser.newPage({ baseURL: origin });
  const robin = await agent('audit-robin');
  const sparrow = await agent('audit-sparrow');
  const trace: Trace[] = [];
  const call = async <T,>(client: Client, tool: string, input: Record<string, unknown>, problem?: string) => {
    const result = await client.callTool({ name: tool, arguments: input });
    trace.push({ tool, input, result: result.structuredContent });
    const body = result.structuredContent as { ok: boolean; result?: T; problem?: { code: string } };
    if (problem) {
      assert.equal(body?.problem?.code, problem, JSON.stringify(result));
      return;
    }
    assert.equal(body?.ok, true, JSON.stringify(result));
    return body.result!;
  };
  try {
    await Promise.all([signIn(admin, 'admin'), signIn(owner, 'reader'), signIn(reader, 'account')]);
    await submitAction(admin, '/work/groups', { name: 'Orchard working group' });
    await admin.goto('/work');
    const groupPath = (await admin.getByRole('link', { name: 'Orchard working group' }).getAttribute('href'))!;
    const group = groupPath.split('/').at(-1)!;
    await submitAction(admin, groupPath + '/members', { email: 'reader@treeseed.local', role: 'editor' });
    await submitAction(admin, groupPath + '/members', { email: 'account@treeseed.local', role: 'reader' });

    await owner.goto(groupPath);
    await owner.getByRole('button', { name: 'New book', exact: true }).click();
    await expect(owner.getByRole('heading', { name: 'Table of contents' })).toBeVisible();
    const draftPath = new URL(owner.url()).pathname;
    const draftId = draftPath.split('/').at(-1)!;
    await captureMockup(owner, 'draft-blank-outline');
    assert.equal((await reader.request.get(draftPath)).status(), 404);
    assert.equal((await admin.request.get(draftPath)).status(), 404);
    await call(robin, 'getBookDraft', { draft: draftId }, 'scope_required');
    await call(sparrow, 'getBookDraft', { draft: draftId }, 'scope_required');
    assert.deepEqual(await call(robin, 'listBookDrafts', {}), { items: [] });

    await owner.getByRole('button', { name: 'Edit book title' }).click();
    await owner.getByRole('textbox', { name: 'Book title', exact: true }).fill('Orchard pathways handbook');
    await owner.getByRole('textbox', { name: 'Book title', exact: true }).press('Enter');
    await owner.getByRole('button', { name: 'Add chapter', exact: true }).click();
    await owner.getByLabel('Chapter name').fill('Arrive and orient');
    await owner.getByRole('button', { name: 'Add section to Arrive and orient' }).click();
    await owner.getByLabel('Section name').fill(firstSection);
    const notes = owner.getByRole('textbox', { name: 'Planning notes' });
    await notes.fill(privateNote);
    await owner.getByRole('button', { name: 'Add section to Arrive and orient' }).click();
    await owner.getByLabel('Section name').fill('Prepare a return visit');
    const secondHandle = owner.getByRole('button', { name: 'Reorder Prepare a return visit' });
    await secondHandle.press('ArrowUp');
    await expect(owner.locator('.draft-sections .draft-item').first()).toHaveText('Prepare a return visit');

    await owner.getByRole('button', { name: 'Add chapter', exact: true }).click();
    await owner.getByLabel('Chapter name').fill('Inspect the orchard');
    await owner.getByRole('button', { name: 'Add section to Inspect the orchard' }).click();
    await owner.getByLabel('Section name').fill('Check the northern loop');
    const inspect = owner.getByRole('button', { name: 'Reorder Inspect the orchard' });
    await inspect.dragTo(owner.getByRole('button', { name: 'Reorder Arrive and orient' }), { targetPosition: { x: 9, y: 3 } });
    await expect(owner.locator('.draft-chapters > li').first().locator('.draft-item').first()).toHaveText('Inspect the orchard');
    await owner.getByRole('button', { name: 'Collapse all chapters' }).click();
    await expect(owner.getByRole('button', { name: firstSection, exact: true })).toHaveCount(0);
    await owner.getByRole('button', { name: 'Expand all chapters' }).click();
    await owner.getByRole('button', { name: firstSection, exact: true }).click();
    await expect(notes).toContainText(privateNote);
    await captureMockup(owner, 'draft-section-plan');
    await owner.getByRole('button', { name: 'Save section' }).click();
    await expect(owner.getByRole('status')).toHaveText('Draft saved.');
    await owner.goto('/work');
    await owner.getByRole('link', { name: 'Orchard pathways handbook', exact: true }).click();
    await expect(owner.getByRole('button', { name: firstSection, exact: true })).toHaveCount(0);
    await owner.getByRole('button', { name: 'Expand Arrive and orient' }).click();
    await owner.getByRole('button', { name: firstSection, exact: true }).click();

    await owner.getByRole('button', { name: 'Open book editor' }).click();
    const text = owner.getByRole('textbox', { name: 'Section text' });
    await text.fill(firstText);
    await owner.getByRole('button', { name: 'Full screen', exact: true }).click();
    await expect(owner.getByRole('button', { name: 'Exit full screen', exact: true })).toBeVisible();
    await owner.getByRole('button', { name: 'Exit full screen', exact: true }).click();
    await expect(owner.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible();
    await expect(owner.getByText(privateNote, { exact: true })).toBeVisible();
    await captureMockup(owner, 'draft-section-writing');
    await owner.getByRole('button', { name: 'Open outline' }).click();
    await expect(owner.getByRole('button', { name: firstSection, exact: true })).toHaveAttribute('aria-current', 'location');
    await owner.getByRole('button', { name: 'Preview draft' }).click();
    await expect(owner.getByRole('heading', { name: 'Preview draft' })).toBeVisible();
    assert.match(owner.url(), /\/preview\?revision=3$/);
    await expect(owner.getByText(firstText, { exact: true })).toBeVisible();
    await expect(owner.getByText(privateNote, { exact: true })).toHaveCount(0);
    await captureMockup(owner, 'draft-reader-preview');
    await owner.getByRole('button', { name: 'Save edition', exact: true }).click();
    await owner.waitForURL(/\/work\/books\/[^?]+\?edition=/);
    const firstUrl = new URL(owner.url());
    const book = firstUrl.pathname.split('/').at(-1)!;
    const firstEdition = firstUrl.searchParams.get('edition')!;
    await expect(owner.getByText(firstText, { exact: true })).toBeVisible();
    await expect(owner.getByText(privateNote, { exact: true })).toHaveCount(0);
    const anchor = (await owner.getByRole('navigation', { name: 'Contents' }).getByRole('link', { name: firstSection, exact: true }).getAttribute('href'))!;
    assert.match(anchor, new RegExp('^#edition-' + firstEdition + '-[a-f0-9-]{36}$'));
    assert.equal((await reader.request.get(firstUrl.href)).status(), 200);
    assert.deepEqual(await (await owner.request.get('/api/v1/collections')).json(), []);
    const retried = await submitAction(owner, draftPath, { action: 'finish', revision: '3' });
    assert.equal(retried.headers().location, firstUrl.pathname + firstUrl.search);
    await captureMockup(owner, 'draft-saved-edition');

    await owner.getByRole('button', { name: 'Revise edition' }).click();
    await expect(owner.getByRole('heading', { name: 'Table of contents' })).toBeVisible();
    const revisionPath = new URL(owner.url()).pathname;
    const revisionId = revisionPath.split('/').at(-1)!;
    await expect(owner.getByRole('button', { name: firstSection, exact: true })).toHaveCount(0);
    await owner.getByRole('button', { name: 'Grant Robin 24-hour access' }).click();
    await expect(owner.getByRole('status')).toHaveText('Draft access granted.');
    const listed = await call<{ items: { draft: string }[] }>(robin, 'listBookDrafts', {});
    assert.equal(listed?.items[0]?.draft, revisionId);
    await call(sparrow, 'getBookDraft', { draft: revisionId }, 'scope_required');
    await owner.getByRole('button', { name: 'Revoke access for Robin' }).click();
    await expect(owner.getByRole('status')).toHaveText('Draft access revoked.');
    await call(robin, 'getBookDraft', { draft: revisionId }, 'grant_revoked');
    await owner.getByRole('button', { name: 'Grant Robin 24-hour access' }).click();
    await expect(owner.getByRole('status')).toHaveText('Draft access granted.');
    const current = (await call<BookDraft>(robin, 'getBookDraft', { draft: revisionId }))!;
    assert.equal(current.base, firstEdition);
    const selected = current.outline.chapters.flatMap(chapter => chapter.sections).find(section => section.title === firstSection)!;
    assert.ok(anchor.endsWith(selected.id));
    assert.equal(selected.notes.trim(), privateNote);
    selected.markdown = secondText + code;
    selected.notes = 'Agent-only planning note.';
    current.outline.chapters.push({ id: randomUUID(), title: 'Care for the paths', sections: [
      { id: randomUUID(), title: 'Clear a safe crossing', notes: '', markdown: 'Begin where the north loop crosses the drainage channel. Pick up loose branches by hand before bringing the rake through. Leave the low plants on the bank in place. Their roots hold the edge together after a storm. If you find a board moving underfoot, close the crossing and report its location before attempting any repair.' },
      { id: randomUUID(), title: 'Make a morning check', notes: '', markdown: 'Take the same route at the start of each shift. Note the time, surface conditions, and the location of anything a visitor would need to step around. Compare the note with the previous inspection. A short record of a clear path is useful when deciding whether to reopen a route after rain.' },
    ] });
    const updated = (await call<BookDraft>(robin, 'saveBookDraft', { draft: revisionId, revision: current.revision, outline: current.outline }))!;
    const duplicate = (await call<BookDraft>(robin, 'saveBookDraft', { draft: revisionId, revision: current.revision, outline: current.outline }))!;
    assert.equal(duplicate.revision, updated.revision);
    await call(robin, 'previewBookDraft', { draft: revisionId, revision: current.revision }, 'conflict');
    const planned = (await call<{ markdown: string }>(robin, 'previewBookDraft', { draft: revisionId, revision: updated.revision }))!;
    assert.match(planned.markdown, /northern loop every Monday/);
    assert.doesNotMatch(planned.markdown, /Agent-only planning note/);

    const stalePath = (await submitAction(admin, '/work/drafts', { group, book, base: firstEdition })).headers().location;
    await admin.goto(stalePath);
    await admin.getByRole('button', { name: 'Open book editor' }).click();
    await admin.getByRole('textbox', { name: 'Section text' }).fill('Keep this unfinished thought.');
    await admin.getByRole('button', { name: 'Save draft' }).click();
    await expect(admin.getByRole('status')).toHaveText('Draft saved.');

    const revised = (await call<DraftEdition>(robin, 'saveBookDraftEdition', { draft: revisionId, revision: updated.revision }))!;
    assert.equal(revised.number, 2);
    assert.deepEqual(await call(robin, 'saveBookDraftEdition', { draft: revisionId, revision: updated.revision }), revised);
    await owner.goto(revised.path);
    await expect(owner.getByText(secondText, { exact: true })).toBeVisible();
    await expect(owner.locator('code .token.property')).toHaveText(['"trail"', '"minutes"']);
    await expect(owner.getByRole('navigation', { name: 'Contents' }).getByRole('link', { name: firstSection, exact: true }))
      .toHaveAttribute('href', '#edition-' + revised.edition + '-' + selected.id);
    await captureMockup(owner, 'draft-saved-revision');
    await owner.getByRole('button', { name: 'Revise edition' }).click();
    await owner.getByRole('button', { name: 'Expand Arrive and orient' }).click();
    await owner.getByRole('button', { name: firstSection, exact: true }).click();
    await owner.getByRole('button', { name: 'Open book editor' }).click();
    await expect(owner.locator('.draft-writing .cm-content')).toContainText('trail');
    await expect(owner.getByText('Agent-only planning note.', { exact: true })).toBeVisible();
    await captureMockup(owner, 'draft-code-editor');
    await owner.goto(firstUrl.href);
    await expect(owner.getByText(firstText, { exact: true })).toBeVisible();
    await expect(owner.getByText(secondText, { exact: true })).toHaveCount(0);

    await admin.goto(preview(stalePath.split('/').at(-1)!, 2));
    await expect(admin.getByText('A newer edition was saved.')).toBeVisible();
    await expect(admin.getByText('Keep this unfinished thought.', { exact: true })).toBeVisible();
    await submitAction(admin, stalePath, { action: 'finish', revision: '2' }, 409);
    await captureMockup(admin, 'draft-stale-base');

    await submitAction(admin, groupPath + '/members', { email: 'reader@treeseed.local', role: 'reader' });
    await call(robin, 'getBookDraft', { draft: revisionId }, 'not_authorized');
    assert.deepEqual(await call(robin, 'listBookDrafts', {}), { items: [] });
    const directory = process.env.TREESEED_MOCKUP_DIRECTORY;
    if (directory) {
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, 'mcp-drafts.json'), JSON.stringify(trace, null, 2));
    }
  } finally {
    await Promise.all([browser.close(), robin.close(), sparrow.close()]);
  }
});
