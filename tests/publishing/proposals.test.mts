import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { expect } from '@playwright/test';
import { chromium, type Page } from 'playwright';
import { writeEvidenceLink } from '../../packages/knowledge/src/evidence-links.ts';
import type { ProposalDiscovery, ProposalInput, ProposalSaveResult, ProposalValidation } from '../../packages/publication/src/collection-proposal-contract.ts';
import { captureMockup } from './mockup-capture.mts';
import { origin, submitAction } from './state-fixture.mts';

const provider = process.env.TREESEED_ACCEPTANCE_IDENTITY_ORIGIN;
const notes = 'Lead with the field guide, then include the updated watering checklist for summer volunteers.';
const intro = '# Get oriented\n\nStart at the map near the eastern gate. Ask volunteers to walk the full route before leaving tools along the path. Hold a short safety briefing for anyone who hasn’t worked the upper plot.\n\n';
const body = (note: string) => intro + '## Prepare the ground\n\n' + note + '\n\n## Follow up\n\nWrite down anything that changed, and share the notes with the next volunteer team during the weekend handoff.';

async function signIn(page: Page, user: string, path = '/auth/sign-in', destination = '/work') {
  await page.goto(path);
  await page.locator('#username').fill(user);
  await page.locator('#password').fill('audit-only-password');
  await page.locator('#kc-login').click();
  await page.waitForURL(origin! + destination);
}

async function agent(clientId: string) {
  const token = await fetch(new URL('/realms/treeseed/protocol/openid-connect/token', provider), {
    method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: 'audit-agent-only' }),
  });
  assert.equal(token.status, 200);
  const { access_token } = await token.json() as { access_token: string };
  const client = new Client({ name: 'collection-proposals-audit', version: '1' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin), {
    requestInit: { headers: { Authorization: 'Bearer ' + access_token } },
  }));
  return client;
}

async function exactBook(publisher: Page, group: string, title: string, markdown: string, extra: Record<string, string> = {}) {
  const saved = await submitAction(publisher, '/work/books', { group, title, markdown, ...extra });
  const path = saved.headers().location;
  assert.ok(path);
  await publisher.goto(path);
  const id = await publisher.locator('input[name="base"]').inputValue();
  return { id, book: path.split('/').at(-1)! };
}

async function legacyPreview(publisher: Page, path: string, editions: string[]) {
  const response = await submitAction(publisher, path + '/preview', { editions: editions.join(',') }, 200);
  const review = /name="review" value="([^"]+)"/.exec(await response.text())?.[1];
  assert.ok(review);
  return review;
}

async function exactRelease(publisher: Page, path: string, review: string) {
  const released = await submitAction(publisher, path + '/publish', { review });
  const exact = released.headers().location;
  assert.ok(exact);
  return exact;
}

test('save and reopen a private exact collection proposal with validation and scoped MCP', { skip: !origin || !provider }, async () => {
  const browser = await chromium.launch();
  const [publisher, editor, reader, visitor] = await Promise.all(Array.from({ length: 4 }, () => browser.newPage({ baseURL: origin })));
  for (const page of [publisher, editor, reader, visitor]) page.setDefaultTimeout(8500);
  const [robin, sparrow] = await Promise.all([agent('audit-robin'), agent('audit-sparrow')]);
  const trace: { tool: string; input: object; result: unknown }[] = [];

  async function call<T>(tool: string, args: Record<string, unknown>, problem?: string, client = robin) {
    const reply = await client.callTool({ name: tool, arguments: args });
    trace.push({ tool, input: args, result: reply.structuredContent });
    const result = reply.structuredContent as { ok: boolean; result: T; problem?: { code: string } };
    if (problem) {
      assert.equal(result.problem?.code, problem, JSON.stringify(reply));
      return;
    }
    assert.equal(result.ok, true, JSON.stringify(reply));
    return result.result;
  }

  try {
    await Promise.all([signIn(publisher, 'admin'), signIn(editor, 'reader'), signIn(reader, 'account')]);
    await submitAction(publisher, '/work/groups', { name: 'Harbor Garden editors' });
    await submitAction(publisher, '/work/groups', { name: 'Orchard planning' });
    await publisher.goto('/work');
    const listPath = (await publisher.getByRole('link', { name: 'Harbor Garden editors' }).getAttribute('href'))!;
    const otherGroup = (await publisher.getByRole('link', { name: 'Orchard planning' }).getAttribute('href'))!.split('/').at(-1)!;
    const group = listPath.split('/').at(-1)!;
    await submitAction(publisher, listPath + '/members', { email: 'reader@treeseed.local', role: 'editor' });
    await submitAction(publisher, listPath + '/members', { email: 'account@treeseed.local', role: 'reader' });
    const guide = await exactBook(publisher, group, 'Compost field guide', body('Use the dry leaves stored in the lower shed to cover fresh food scraps.'));
    const updated = await exactBook(publisher, group, 'Compost field guide', body('Use dry leaves from the new bins near the eastern gate. If they are damp, move a few handfuls to a covered tray first.'), { book: guide.book, base: guide.id });
    const upload = await publisher.request.post(listPath + '/evidence', {
      headers: { Origin: origin! }, multipart: { payload: JSON.stringify({ type: 'file', title: 'Volunteer roster' }),
        file: { name: 'roster.txt', mimeType: 'text/plain', buffer: Buffer.from('Private example shift roster') } },
    });
    assert.equal(upload.status(), 200, await upload.text());
    const roster = writeEvidenceLink({ id: randomUUID(), revision: (await upload.json()).revision, label: 'Volunteer roster' });
    const beds = await exactBook(publisher, group, 'Preparing a garden bed', body('Turn the soil after the heavy rain has drained.') + '\n\n' + roster);
    const checklist = await exactBook(publisher, group, 'Watering checklist', body('Use the starting list to check the hose and the rain gauge.'), { related: guide.id });
    const broken = await exactBook(publisher, group, 'Unfinished seed notes', body('Return to the reference after the trial.') + '\n\n' +
      writeEvidenceLink({ id: randomUUID(), revision: randomUUID(), label: 'Missing field sheet' }));
    const secret = await exactBook(publisher, otherGroup, 'Private orchard notes', body('This working group keeps a separate field guide.'));
    const collection = (await submitAction(publisher, '/work/collections', { group, title: 'Soil and compost', slug: 'soil-and-compost' })).headers().location!;
    const id = collection.split('/').at(-1)!;
    const dataPath = collection + '/proposal-data';
    const initial = await exactRelease(publisher, collection, await legacyPreview(publisher, collection, [guide.id, beds.id]));
    const first = { id: initial.split('/').at(-1)!, withdrawn: false };
    await call('findCollectionEditions', { id }, 'scope_required');
    assert.equal((await visitor.request.get(dataPath)).status(), 403);
    assert.equal((await reader.request.get(dataPath)).status(), 403);
    await reader.goto(collection);
    await expect(reader.getByRole('heading', { name: 'Release history' })).toBeVisible();
    await expect(reader.getByRole('button', { name: 'Save proposal' })).toHaveCount(0);
    const signedOut = await visitor.request.get(collection, { maxRedirects: 0 });
    assert.equal(new URL(signedOut.headers().location!, origin).searchParams.get('continue'), collection);

    const order = async (page: Page, expected: string[]) => {
      await expect(page.getByRole('list', { name: 'Release order' }).locator('[data-proposal-row]'))
        .toHaveCount(expected.length);
      await expect.poll(() => page.getByRole('list', { name: 'Release order' }).locator('[data-proposal-row]').evaluateAll(rows =>
        rows.map(row => (row as HTMLElement).dataset.proposalRow))).toEqual(expected);
    };
    await publisher.goto(collection);
    await expect(publisher.getByRole('heading', { name: 'Books in this release' })).toBeVisible();
    await expect(publisher.getByRole('button', { name: 'Preview release' })).toBeDisabled();
    await order(publisher, [guide.id, beds.id]);
    await captureMockup(publisher, 'proposal-start');
    await publisher.getByRole('button', { name: 'Change edition of Compost field guide' }).click();
    await publisher.getByRole('button', { name: 'Use Compost field guide · Edition 2', exact: true }).click();
    await publisher.getByRole('button', { name: 'Add a book', exact: true }).click();
    await publisher.getByLabel('Search books').fill('watering');
    await expect(publisher.getByRole('link', { name: 'Watering checklist', exact: true })).toBeVisible();
    await captureMockup(publisher, 'proposal-search');
    await publisher.getByRole('button', { name: 'Add Watering checklist · Edition 1', exact: true }).click();
    await order(publisher, [updated.id, beds.id, checklist.id]);

    const handle = publisher.getByRole('button', { name: 'Reorder Watering checklist' });
    await handle.dragTo(publisher.locator('[data-proposal-row="' + updated.id + '"]'), { targetPosition: { x: 55, y: 6 } });
    await order(publisher, [checklist.id, updated.id, beds.id]);
    await handle.focus();
    await handle.press('ArrowDown');
    await order(publisher, [updated.id, checklist.id, beds.id]);
    await publisher.getByLabel('Private note (optional)').fill(notes);
    await publisher.getByRole('button', { name: 'Check selection' }).click();
    await expect(publisher.getByRole('heading', { name: 'Proposal checks' })).toBeVisible();
    await expect(publisher.getByText(/links to an exact edition of “Compost field guide”/)).toBeVisible();
    await expect(publisher.getByText(/stays private: Volunteer roster/)).toBeVisible();
    await captureMockup(publisher, 'proposal-checked');
    await publisher.getByRole('button', { name: 'Save proposal' }).click();
    await expect(publisher.getByText('Private proposal saved.')).toBeVisible();
    await publisher.reload();
    await order(publisher, [updated.id, checklist.id, beds.id]);
    await expect(publisher.getByLabel('Private note (optional)')).toHaveValue(notes);
    await expect(publisher.getByRole('button', { name: 'Preview release' })).toBeEnabled();
    await captureMockup(publisher, 'proposal-saved');

    await publisher.getByRole('button', { name: 'Preview release' }).click();
    await expect(publisher.getByRole('heading', { name: 'Preview · Soil and compost', exact: true })).toBeVisible();
    await expect(publisher.locator('.release-book > header h2')).toHaveText(['Compost field guide', 'Watering checklist', 'Preparing a garden bed']);
    await expect(publisher.getByRole('region', { name: 'Release warnings' })).toContainText('Volunteer roster');
    await captureMockup(publisher, 'proposal-preview');
    const staged = await publisher.locator('input[name="review"]').inputValue();
    await visitor.goto('/read/soil-and-compost');
    await expect(visitor.locator('.release-book > header h2')).toHaveText(['Compost field guide', 'Preparing a garden bed']);
    await expect(visitor.getByText(notes, { exact: true })).toHaveCount(0);

    await editor.goto(collection);
    await expect(editor.getByRole('button', { name: 'Preview release' })).toHaveCount(0);
    await order(editor, [updated.id, checklist.id, beds.id]);
    assert.equal((await editor.request.post(collection + '/preview', {
      form: { proposalRevision: '1' }, headers: { Origin: origin! }, maxRedirects: 0,
    })).status(), 403);
    await editor.getByRole('button', { name: 'Grant proposal access to Robin' }).click();
    await expect(editor.getByRole('button', { name: 'Revoke proposal access for Robin' })).toBeVisible();
    await call('findCollectionEditions', { id }, 'scope_required', sparrow);
    const result = await call<ProposalDiscovery>('findCollectionEditions', { id, q: 'compost' });
    assert.deepEqual(result?.items.map(item => item.id), [updated.id, guide.id]);
    assert.deepEqual(result?.proposal.base, first);
    assert.equal(result?.proposal.revision, 1);
    assert.deepEqual(result?.proposal.editions.map(edition => edition.id), [updated.id, checklist.id, beds.id]);
    const proposed = { revision: 1, base: first, editions: [updated.id, checklist.id, beds.id] };
    const invalid: ProposalInput = { ...proposed, editions: [updated.id, guide.id, broken.id, secret.id] };
    const checks = await call<ProposalValidation>('validateCollectionManifest', { id, proposal: invalid });
    assert.equal(checks?.ready, false);
    assert.deepEqual(checks?.issues.map(issue => issue.code).sort(), ['duplicate_book', 'missing_evidence', 'unavailable_edition']);
    const rejected = await call<ProposalSaveResult>('saveCollectionProposal', { id, request: randomUUID(), proposal: invalid });
    assert.equal(rejected?.saved, null);
    const checked = { ...proposed, editions: [beds.id, updated.id, checklist.id], note: 'Agent proposed putting the bed preparation first.' };
    const change = { id, request: randomUUID(), proposal: checked };
    const saved = await call<ProposalSaveResult>('saveCollectionProposal', change);
    assert.equal(saved?.saved?.revision, 2);
    assert.deepEqual(await call('saveCollectionProposal', change), saved);
    await call('saveCollectionProposal', { ...change, proposal: { ...checked, note: 'Different note' } }, 'conflict');
    await call('saveCollectionProposal', { ...change, request: randomUUID() }, 'conflict');
    await submitAction(publisher, collection + '/publish', { review: staged }, 409);

    await editor.getByRole('button', { name: 'Revoke proposal access for Robin' }).click();
    await expect(editor.getByRole('button', { name: 'Grant proposal access to Robin' })).toBeVisible();
    await call('saveCollectionProposal', change, 'grant_revoked');
    await editor.getByRole('button', { name: 'Grant proposal access to Robin' }).click();
    await expect(editor.getByRole('button', { name: 'Revoke proposal access for Robin' })).toBeVisible();
    await submitAction(publisher, listPath + '/members', { email: 'reader@treeseed.local', role: 'reader' });
    await call('findCollectionEditions', { id }, 'scope_required');

    const second = await exactRelease(publisher, collection, await legacyPreview(publisher, collection, [updated.id]));
    await submitAction(publisher, collection + '/preview', { proposalRevision: '2' }, 409);
    await publisher.goto(collection);
    await expect(publisher.getByRole('button', { name: 'Use latest release as base' })).toBeVisible();
    await order(publisher, [beds.id, updated.id, checklist.id]);
    assert.notEqual(second, initial);
    await captureMockup(publisher, 'proposal-stale');
    await publisher.getByRole('button', { name: 'Use latest release as base' }).click();
    await publisher.getByRole('button', { name: 'Save proposal' }).click();
    await expect(publisher.getByText('Private proposal saved.')).toBeVisible();
    await publisher.getByRole('button', { name: 'Preview release' }).click();
    await expect(publisher.locator('.release-book > header h2')).toHaveText(['Preparing a garden bed', 'Compost field guide', 'Watering checklist']);
    const rebased = await publisher.locator('input[name="review"]').inputValue();
    const final = await exactRelease(publisher, collection, rebased);
    assert.equal(await exactRelease(publisher, collection, rebased), final);
    await visitor.goto(final);
    await expect(visitor.locator('.release-book > header h2')).toHaveText(['Preparing a garden bed', 'Compost field guide', 'Watering checklist']);
    await expect(visitor.getByText(checked.note, { exact: true })).toHaveCount(0);
    await publisher.goto(collection + '?tab=history');
    await expect(publisher.getByRole('link', { name: 'Release 3', exact: true })).toHaveAttribute('href', final);
  } finally {
    const directory = process.env.TREESEED_MOCKUP_DIRECTORY;
    if (directory) {
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, 'proposal-mcp.json'), JSON.stringify(trace, null, 2));
    }
    await Promise.all([robin.close(), sparrow.close(), browser.close()]);
  }
});
