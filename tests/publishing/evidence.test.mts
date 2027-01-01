import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { expect } from '@playwright/test';
import { chromium, type Page } from 'playwright';
import type { BookDraft } from '../../packages/knowledge/src/publishing-drafts.ts';
import type { LibraryItem } from '../../packages/knowledge/src/publishing-evidence.ts';
import { evidencePlacements } from '../../packages/knowledge/src/evidence-links.ts';
import { captureMockup } from './mockup-capture.mts';
import { origin, submitAction, withdrawFixtureRelease } from './state-fixture.mts';

const provider = process.env.TREESEED_ACCEPTANCE_IDENTITY_ORIGIN;
async function surveyMap(page: Page) {
  const picture = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 280;
    const map = canvas.getContext('2d')!;
    map.fillStyle = '#f4f1e5';
    map.fillRect(0, 0, 480, 280);
    map.fillStyle = '#274638';
    map.font = 'bold 22px sans-serif';
    map.fillText('Orchard access map', 24, 36);
    map.font = '15px sans-serif';
    map.fillText('Eastern gate', 25, 237);
    map.fillText('Willow crossing', 313, 132);
    map.fillText('North loop', 212, 82);
    map.strokeStyle = '#62889a';
    map.lineWidth = 4;
    map.beginPath();
    map.moveTo(342, 54);
    map.lineTo(291, 236);
    map.stroke();
    map.strokeStyle = '#ae7a4c';
    map.lineWidth = 12;
    map.lineCap = 'round';
    map.beginPath();
    map.moveTo(68, 210);
    map.bezierCurveTo(132, 112, 237, 101, 392, 188);
    map.bezierCurveTo(420, 216, 184, 240, 68, 210);
    map.stroke();
    map.fillStyle = '#528265';
    for (const [x, y] of [[118, 86], [145, 80], [177, 79], [177, 165], [242, 154], [213, 196], [261, 187], [386, 91]]) {
      map.beginPath();
      map.arc(x!, y!, 11, 0, Math.PI * 2);
      map.fill();
    }
    map.fillStyle = '#274638';
    map.fillRect(60, 201, 13, 18);
    map.fillRect(309, 156, 25, 8);
    return canvas.toDataURL().split(',')[1]!;
  });
  return Buffer.from(picture, 'base64');
}
const fieldText = 'Start with the gravel path at the eastern gate. After a storm, inspect the crossing by the willow before inviting visitors to walk the longer route. Record whether the gravel is firm and whether the rest area is available.';
const privateExcerpt = 'Check the low crossing with the orchard coordinator.';
const visibleExcerpt = 'The inspection sheet was revised after the winter storm.';

async function signIn(page: Page, user: string) {
  await page.goto('/auth/sign-in');
  await page.locator('#username').fill(user);
  await page.locator('#password').fill('audit-only-password');
  await page.locator('#kc-login').click();
  await page.waitForURL(origin + '/work');
}
async function data(page: Page, url: string, payload: object, bytes?: { name: string; mimeType: string; buffer: Buffer }) {
  const response = await page.request.post(url, { headers: { Origin: origin! },
    multipart: { payload: JSON.stringify(payload), ...(bytes && { file: bytes }) } });
  assert.equal(response.status(), 200, await response.text());
  return response.json() as Promise<LibraryItem>;
}
async function agent() {
  const token = await fetch(new URL('/realms/treeseed/protocol/openid-connect/token', provider), {
    method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: 'audit-robin', client_secret: 'audit-agent-only' }),
  });
  assert.equal(token.status, 200);
  const { access_token } = await token.json() as { access_token: string };
  const client = new Client({ name: 'evidence-audit', version: '1' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin), {
    requestInit: { headers: { Authorization: 'Bearer ' + access_token } },
  }));
  return client;
}

test('source revisions and approved media survive editor changes and exact publication with scoped MCP', { skip: !origin || !provider }, async () => {
  const browser = await chromium.launch();
  const admin = await browser.newPage({ baseURL: origin });
  const visitor = await browser.newPage({ baseURL: origin });
  const owner = await browser.newPage({ baseURL: origin, permissions: ['clipboard-read', 'clipboard-write'] });
  for (const page of [admin, visitor, owner]) page.setDefaultTimeout(8_000);
  const client = await agent();
  const trace: { tool: string; input: object; result: unknown }[] = [];
  async function call<T>(tool: string, args: Record<string, unknown>, problem?: string) {
    const reply = await client.callTool({ name: tool, arguments: args });
    trace.push({ tool, input: args, result: reply.structuredContent });
    const result = reply.structuredContent as { ok: boolean; result: T; problem?: { code: string } };
    if (problem) { assert.equal(result.problem?.code, problem, JSON.stringify(reply)); return; }
    assert.equal(result.ok, true, JSON.stringify(reply));
    return result.result;
  }
  try {
    await Promise.all([signIn(admin, 'admin'), signIn(owner, 'reader')]);
    await submitAction(admin, '/work/groups', { name: 'Orchard research' });
    await admin.goto('/work');
    const groupPath = (await admin.getByRole('link', { name: 'Orchard research' }).getAttribute('href'))!;
    const group = groupPath.split('/').at(-1)!;
    const api = groupPath + '/evidence';
    await submitAction(admin, groupPath + '/members', { email: 'reader@treeseed.local', role: 'editor' });

    await owner.goto(groupPath);
    await owner.getByRole('link', { name: 'Sources', exact: true }).click();
    await owner.getByRole('button', { name: 'Add source' }).click();
    await owner.getByLabel('Source title').fill('Orchard access handbook');
    await owner.getByLabel('Author or organization').fill('Orchard field team');
    await owner.getByLabel('Website address').fill('https://example.org/orchard-guide');
    await owner.getByRole('button', { name: 'Save source' }).click();
    await expect(owner.getByRole('heading', { name: 'Orchard access handbook' })).toBeVisible();
    const sourcePath = new URL(owner.url()).pathname;
    const source = sourcePath.split('/').at(-1)!;
    await expect(owner.getByRole('link', { name: 'Open original' })).toHaveAttribute('href', 'https://example.org/orchard-guide');
    await owner.getByRole('button', { name: 'Add passage' }).click();
    await owner.getByLabel('Page, section, or timestamp').fill('Page 12 · Eastern gate');
    await owner.getByLabel('Link to this passage').fill('https://example.org/orchard-guide#gate');
    await owner.getByRole('textbox', { name: 'Excerpt', exact: true }).fill(visibleExcerpt);
    await owner.getByLabel('Show this excerpt to readers of public releases').check();
    await owner.getByRole('button', { name: 'Save and add another' }).click();
    await expect(owner.getByLabel('Page, section, or timestamp')).toHaveValue('');
    await owner.getByLabel('Page, section, or timestamp').fill('Page 18 · The crossing');
    await owner.getByRole('textbox', { name: 'Excerpt', exact: true }).fill(privateExcerpt);
    await owner.getByRole('button', { name: 'Save passage', exact: true }).click();
    await expect(owner.getByText('Private excerpt')).toBeVisible();
    await owner.getByRole('button', { name: 'Copy citation for Page 12 · Eastern gate' }).click();
    assert.match(await owner.evaluate(() => navigator.clipboard.readText()), /evidence\/placement/);
    await captureMockup(owner, 'evidence-source-details');

    await owner.goto(groupPath + '/media');
    await owner.getByRole('button', { name: 'New folder' }).click();
    await owner.getByLabel('Folder name').fill('Field surveys');
    await owner.getByRole('button', { name: 'Save folder' }).click();
    await expect(owner.getByRole('heading', { name: 'Field surveys' })).toBeVisible();
    await owner.getByRole('button', { name: 'Rename folder' }).click();
    await owner.getByLabel('Folder name').fill('Trail surveys');
    await owner.getByRole('button', { name: 'Save folder' }).click();
    await expect(owner.getByRole('heading', { name: 'Trail surveys' })).toBeVisible();
    await owner.getByRole('button', { name: 'Upload a file' }).click();
    await owner.getByLabel('File', { exact: true }).setInputFiles({ name: 'survey-map.png', mimeType: 'image/png', buffer: await surveyMap(owner) });
    await owner.getByLabel('Display name', { exact: true }).fill('Survey map');
    await owner.getByLabel('Image description').fill('Map of the two orchard paths');
    await owner.getByLabel('Allow this file in public releases').check();
    await owner.getByRole('button', { name: 'Upload file', exact: true }).click();
    await expect(owner.getByRole('img', { name: 'Map of the two orchard paths' })).toBeVisible();
    await owner.getByRole('button', { name: 'Move file to folder' }).click();
    await owner.getByRole('combobox', { name: 'Destination folder', exact: true }).selectOption({ label: 'Uploads' });
    await owner.getByRole('button', { name: 'Move file', exact: true }).click();
    await expect(owner.getByRole('heading', { name: 'Uploads' })).toBeVisible();
    await captureMockup(owner, 'evidence-media-library');

    const download = await data(owner, api, { type: 'file', title: 'Inspection sheet', share: true },
      { name: 'inspection.txt', mimeType: 'text/plain', buffer: Buffer.from('Inspection checklist for the orchard paths.') });
    const confidential = await data(owner, api, { type: 'file', title: 'Private field instructions' },
      { name: 'private.txt', mimeType: 'text/plain', buffer: Buffer.from('Keep this inside the working group.') });
    assert.equal((await visitor.request.get('/work/media/' + confidential.revision)).status(), 403);
    const range = await owner.request.get('/work/media/' + download.revision, { headers: { Range: 'bytes=0-9' } });
    assert.equal(range.status(), 206);
    assert.equal(await range.text(), 'Inspection');

    await owner.goto(groupPath);
    await owner.getByRole('button', { name: 'New book', exact: true }).click();
    await owner.getByRole('button', { name: 'Edit book title', exact: true }).click();
    await owner.getByRole('textbox', { name: 'Book title', exact: true }).fill('Orchard crossings guide');
    await owner.getByRole('textbox', { name: 'Book title', exact: true }).press('Enter');
    await owner.getByRole('button', { name: 'Add chapter', exact: true }).click();
    await owner.getByLabel('Chapter name').fill('Walk the orchard');
    await owner.getByRole('button', { name: 'Add section to Walk the orchard' }).click();
    await owner.getByLabel('Section name').fill('Inspect the crossing');
    await owner.getByRole('button', { name: 'Open book editor' }).click();
    const draftPath = new URL(owner.url()).pathname;
    const draftId = draftPath.split('/').at(-1)!;
    const writer = owner.getByRole('textbox', { name: 'Section text', exact: true });
    await writer.fill(fieldText);
    await writer.press('End');
    await owner.getByRole('button', { name: 'Add media or file', exact: true }).click();
    await owner.getByLabel('File type').selectOption('image');
    await owner.getByLabel('Search files').fill('survey-map');
    await owner.getByRole('button', { name: /Survey map.*survey-map.png/ }).click();
    await captureMockup(owner, 'evidence-media-picker');
    await owner.getByRole('button', { name: 'Insert in section' }).click();
    const placed = owner.getByRole('list', { name: 'Items in this section' });
    await placed.getByRole('button', { name: 'Survey map' }).click();
    await owner.getByLabel('Caption').fill('Use the eastern entrance.');
    await owner.getByRole('button', { name: 'Save details' }).click();
    await placed.getByRole('button', { name: 'Survey map' }).click();
    await owner.getByRole('button', { name: 'Replace file', exact: true }).click();
    await owner.getByRole('button', { name: /Inspection sheet.*inspection.txt/ }).click();
    await owner.getByRole('button', { name: 'Replace with this file' }).click();
    await placed.getByRole('button', { name: 'Inspection sheet' }).click();
    await owner.getByRole('button', { name: 'Remove from section' }).click();
    await expect(placed.getByRole('button', { name: 'Inspection sheet' })).toHaveCount(0);
    await owner.getByRole('button', { name: 'Undo removal' }).click();
    await expect(placed.getByRole('button', { name: 'Inspection sheet' })).toBeVisible();
    // Keep a public image and a private file in the same exact draft.
    for (const name of [/Survey map.*survey-map.png/, /Private field instructions.*private.txt/]) {
      await owner.getByRole('button', { name: 'Add media or file', exact: true }).click();
      await owner.getByRole('button', { name }).click();
      await owner.getByRole('button', { name: 'Insert in section' }).click();
    }
    await owner.getByRole('button', { name: 'Cite a source', exact: true }).click();
    await owner.getByLabel('Search source passages').fill('Eastern gate');
    await owner.getByRole('button', { name: 'Insert citation for Page 12 · Eastern gate' }).click();
    await placed.getByRole('button', { name: /Eastern gate/ }).click();
    await owner.getByRole('button', { name: 'Replace citation', exact: true }).click();
    await owner.getByRole('button', { name: 'Replace citation with Page 18 · The crossing' }).click();
    await placed.getByRole('button', { name: /The crossing/ }).click();
    await owner.getByLabel('Display name', { exact: true }).fill('Crossing reference');
    await owner.getByRole('button', { name: 'Save details' }).click();
    await placed.getByRole('button', { name: 'Crossing reference' }).click();
    await owner.getByRole('button', { name: 'Remove from section' }).click();
    await owner.getByRole('button', { name: 'Undo removal' }).click();
    await expect(placed.getByRole('button')).toHaveCount(4);
    await expect(writer).not.toContainText('/work/evidence/placement/');
    await captureMockup(owner, 'evidence-section-items');

    await owner.getByRole('button', { name: 'Grant Robin 24-hour access' }).click();
    await expect(owner.getByText('Draft access granted.')).toBeVisible();
    await call('getDraftEvidence', { draft: draftId, kind: 'passage' }, 'scope_required');
    await owner.getByRole('button', { name: 'Revoke access for Robin' }).click();
    await expect(owner.getByText('Draft access revoked.')).toBeVisible();
    await owner.getByLabel('Include the working group’s sources and media').check();
    await owner.getByRole('button', { name: 'Grant Robin 24-hour access' }).click();
    await expect(owner.getByText('Draft access granted.')).toBeVisible();
    await owner.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(owner.getByText('Draft saved.')).toBeVisible();
    const current = (await call<BookDraft>('getBookDraft', { draft: draftId }))!;
    const section = current.outline.chapters[0]!.sections[0]!;
    assert.deepEqual(evidencePlacements(section.markdown).map(item => item.label).sort(),
      ['Crossing reference', 'Inspection sheet', 'Private field instructions', 'Survey map']);
    assert.match(section.markdown, /Use%20the%20eastern%20entrance/);
    const list = await call<{ items: LibraryItem[] }>('getDraftEvidence', { draft: draftId, kind: 'passage', q: 'Eastern gate' });
    assert.equal(list?.items.length, 1);
    const captured = (await call<LibraryItem>('saveDraftEvidence', { draft: draftId, entry: {
      type: 'source', sourceKind: 'website', title: 'Walk schedule', original: 'https://example.org/walks',
    } }))!;
    const savedPassage = (await call<LibraryItem>('saveDraftEvidence', { draft: draftId,
      entry: { type: 'passage', source: captured.id, location: 'Morning schedule' },
    }))!;
    const supporting = list!.items[0]!;
    const added = (await call<BookDraft>('changeDraftSectionEvidence', { draft: draftId, revision: current.revision,
      section: section.id, action: 'insert', after: 'Start with the gravel path at the eastern gate.',
      item: { revision: supporting.revision, sourceRevision: supporting.sourceRevision, label: 'Gate citation' },
    }))!;
    assert.equal(evidencePlacements(added.outline.chapters[0]!.sections[0]!.markdown).length, 5);
    await call('changeDraftSectionEvidence', { draft: draftId, revision: current.revision, section: section.id, action: 'remove' }, 'conflict');

    const inline = evidencePlacements(added.outline.chapters[0]!.sections[0]!.markdown).find(item => item.label === 'Gate citation')!;
    const edited = (await call<BookDraft>('changeDraftSectionEvidence', {
      draft: draftId, revision: added.revision, section: section.id, action: 'edit', placement: inline.id,
      item: { revision: inline.revision, sourceRevision: inline.sourceRevision, label: 'Eastern gate citation' },
    }))!;
    const replaced = (await call<BookDraft>('changeDraftSectionEvidence', {
      draft: draftId, revision: edited.revision, section: section.id, action: 'replace', placement: inline.id,
      item: { revision: savedPassage.revision, sourceRevision: captured.revision, label: 'Morning schedule' },
    }))!;
    assert.equal(evidencePlacements(replaced.outline.chapters[0]!.sections[0]!.markdown).find(item => item.id === inline.id)?.label, 'Morning schedule');
    const removed = (await call<BookDraft>('changeDraftSectionEvidence', {
      draft: draftId, revision: replaced.revision, section: section.id, action: 'remove', placement: inline.id,
    }))!;
    assert.equal(evidencePlacements(removed.outline.chapters[0]!.sections[0]!.markdown).length, 4);
    const final = (await call<BookDraft>('changeDraftSectionEvidence', {
      draft: draftId, revision: removed.revision, section: section.id, action: 'insert',
      item: { revision: supporting.revision, sourceRevision: supporting.sourceRevision, label: 'Gate citation' },
    }))!;

    await owner.goto(draftPath + '/preview?revision=' + final.revision);
    await expect(owner.getByText(privateExcerpt)).toBeVisible();
    await expect(owner.getByText(visibleExcerpt)).toBeVisible();
    await expect(owner.getByRole('img', { name: 'Map of the two orchard paths' })).toBeVisible();
    await expect(owner.getByText('Use the eastern entrance.')).toBeVisible();
    await captureMockup(owner, 'evidence-draft-preview');
    await owner.getByRole('button', { name: 'Save edition' }).click();
    await owner.waitForURL(/\/work\/books\/.*\?edition=/);
    const exact = new URL(owner.url());
    const edition = exact.searchParams.get('edition')!;
    await owner.goto(sourcePath);
    await expect(owner.getByRole('link', { name: 'Inspect the crossing' })).toHaveAttribute('href',
      exact.pathname + exact.search + '#edition-' + edition + '-' + section.id);
    await captureMockup(owner, 'evidence-cited-in');
    await owner.getByRole('button', { name: 'Edit passage Page 18 · The crossing' }).click();
    await owner.getByRole('textbox', { name: 'Excerpt', exact: true }).fill('Changed after the edition was saved.');
    await owner.getByRole('button', { name: 'Save passage', exact: true }).click();
    await expect(owner.getByText('Changed after the edition was saved.')).toBeVisible();
    await owner.getByRole('button', { name: 'Remove source' }).click();
    await owner.getByRole('button', { name: 'Confirm removal' }).click();
    await owner.waitForURL(origin + groupPath + '/sources');
    await expect(owner.getByRole('link', { name: 'Orchard access handbook' })).toHaveCount(0);
    await owner.goto(exact.href);
    await expect(owner.getByText(privateExcerpt)).toBeVisible();
    await expect(owner.getByText('Changed after the edition was saved.')).toHaveCount(0);

    const collection = (await submitAction(admin, '/work/collections', { group, title: 'Orchard walks', slug: 'orchard-walks' })).headers().location;
    const preview = await admin.request.post(collection + '/preview', { form: { editions: edition }, headers: { Origin: origin! } });
    const review = /name="review" value="([^"]+)"/.exec(await preview.text())?.[1];
    assert.ok(review);
    const release = (await submitAction(admin, collection + '/publish', { review })).headers().location;
    await visitor.goto(release);
    assert.equal((await visitor.request.get(release + '/media/' + download.revision)).status(), 200);
    assert.equal((await visitor.request.get(release + '/media/' + confidential.revision)).status(), 404);
    await expect(visitor.getByText(privateExcerpt)).toHaveCount(0);
    await expect(visitor.getByText(visibleExcerpt)).toBeVisible();
    await captureMockup(visitor, 'evidence-public-reader');
    await owner.goto(draftPath);
    await owner.getByRole('button', { name: 'Revoke access for Robin' }).click();
    await expect(owner.getByText('Draft access revoked.')).toBeVisible();
    await call('getDraftEvidence', { draft: draftId, kind: 'passage' }, 'grant_revoked');
    await withdrawFixtureRelease(admin, collection!, release.split('/').at(-1)!);
    assert.equal((await visitor.request.get(release + '/media/' + download.revision)).status(), 404);
    const directory = process.env.TREESEED_MOCKUP_DIRECTORY;
    if (directory) await writeFile(join(directory, 'evidence-mcp.json'), JSON.stringify(trace, null, 2));
  } finally {
    await Promise.all([browser.close(), client.close()]);
  }
});
