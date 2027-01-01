import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { expect } from '@playwright/test';
import { chromium, type Page } from 'playwright';
import { editorialPath } from '../../packages/knowledge/src/editorial-contract.ts';
import { writeEvidenceLink } from '../../packages/knowledge/src/evidence-links.ts';
import { captureMockup } from './mockup-capture.mts';
import { fixtureSql, origin, submitAction } from './state-fixture.mts';

const provider = process.env.TREESEED_ACCEPTANCE_IDENTITY_ORIGIN;
const mail = process.env.TREESEED_ACCEPTANCE_MAIL_ORIGIN;
const title = 'Orchard crossings field guide';
const subject = 'TreeSeed review action required';
const excerpt = 'Inspect the gravel surface after storms and note any unstable stones or standing water.';
const quote = 'The crossing is always safe after rain.';
const changes = 'Qualify the rain advice with the handbook’s inspection guidance.';
const report = 'The handbook describes an inspection after storms. It does not support the claim that every crossing is safe.';
const chapter = '## Walk the orchard\n\nStart the route at the eastern gate and walk toward the willow. Take time to compare the dry gravel path with the lower route. Staff record maintenance checks before inviting visitors onto the longer trail.\n\n';
const other = '\n\n### Report an obstruction\n\nWrite down where an obstruction begins and who reported it. A photo that shows the whole path helps the maintenance crew plan the clean-up. Leave a spare copy of the field notes at the eastern gate.';
const revised = 'Inspect the crossing after heavy rain and keep it closed if the surface is unstable.';

async function signIn(page: Page, user: string, path = '/auth/sign-in', destination = '/work') {
  await page.goto(path);
  await page.locator('#username').fill(user);
  await page.locator('#password').fill('audit-only-password');
  await page.locator('#kc-login').click();
  await page.waitForURL(origin! + destination);
}

async function agent(clientId: string) {
  const exchange = await fetch(new URL('/realms/treeseed/protocol/openid-connect/token', provider), {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: 'audit-agent-only' }),
  });
  assert.equal(exchange.status, 200);
  const { access_token } = await exchange.json() as { access_token: string };
  const client = new Client({ name: 'editorial-audit', version: '1' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin), {
    requestInit: { headers: { Authorization: 'Bearer ' + access_token } },
  }));
  return client;
}

async function notification(address: string, mailSubject: string, link: string) {
  await expect.poll(async () => {
    const listing = await fetch(mail + '/api/v1/search?query=' + encodeURIComponent('to:' + address));
    const messages = (await listing.json()).messages as Array<{ ID: string; Subject: string }> | undefined;
    const bodies = await Promise.all((messages ?? []).filter(message => message.Subject === mailSubject).map(async ({ ID }) => {
      const response = await fetch(mail + '/api/v1/message/' + ID);
      return (await response.json()).Text;
    }));
    return bodies.filter(body => body?.includes(origin + link)).length;
  }, { timeout: 12000 }).toBe(1);
}

test('reviewers and agents collaborate on exact editions and publishers can publish without sign-off', { skip: !origin || !provider || !mail }, async () => {
  const browser = await chromium.launch();
  const [author, reviewer, otherEditor, outsider, visitor] = await Promise.all(Array.from({ length: 5 }, () => browser.newPage({ baseURL: origin })));
  for (const page of [author, reviewer, otherEditor, outsider, visitor]) page.setDefaultTimeout(8500);
  const [robin, sparrow] = await Promise.all([agent('audit-robin'), agent('audit-sparrow')]);
  const trace: { tool: string; input: object; result: unknown }[] = [];

  type Result = { candidate: { id: string; evidence: Record<string, { excerpt?: string }> }; baseline: { id: string } | null;
    status: string; findings: { kind: string; author: string; text: string }[] };
  async function call<T = Result>(tool: string, args: Record<string, unknown>, problem?: string, client = robin) {
    const reply = await client.callTool({ name: tool, arguments: args });
    trace.push({ tool, input: args, result: reply.structuredContent });
    const result = reply.structuredContent as { ok: boolean; result: T; problem?: { code: string } };
    if (problem) { assert.equal(result.problem?.code, problem, JSON.stringify(reply)); return; }
    assert.equal(result.ok, true, JSON.stringify(reply));
    return result.result;
  }

  try {
    await Promise.all([signIn(author, 'admin'), signIn(reviewer, 'reader'), signIn(otherEditor, 'account')]);
    await submitAction(author, '/work/groups', { name: 'Orchard research' });
    await author.goto('/work');
    const groupPath = (await author.getByRole('link', { name: 'Orchard research' }).getAttribute('href'))!;
    const group = groupPath.split('/').at(-1)!;
    await submitAction(author, groupPath + '/members', { email: 'reader@treeseed.local', role: 'reader' });
    await submitAction(author, groupPath + '/members', { email: 'account@treeseed.local', role: 'editor' });

    async function saveEvidence(payload: object) {
      const result = await author.request.post(groupPath + '/evidence', {
        headers: { Origin: origin! }, multipart: { payload: JSON.stringify(payload) },
      });
      assert.equal(result.status(), 200, await result.text());
      return result.json();
    }
    const source = await saveEvidence({ type: 'source', sourceKind: 'website', title: 'Orchard operations handbook',
      attribution: 'Orchard field team', original: 'https://example.org/field-handbook' });
    const passage = await saveEvidence({ type: 'passage', source: source.id, location: 'Page 12 · Inspect a crossing', excerpt });
    const placement = writeEvidenceLink({ id: randomUUID(), revision: passage.revision, sourceRevision: source.revision, label: 'Handbook inspection guidance' });
    const bookMarkdown = (advice: string) =>
      chapter + '### Inspect the crossing\n\n' + advice + ' Check the path near the willow before taking visitors beyond the lower gate. ' + placement + other;
    const created = await submitAction(author, '/work/books', { group, title, markdown: bookMarkdown(quote) });
    const bookPath = created.headers().location!;
    const book = bookPath.split('/').at(-1)!;
    const ordered = async () => {
      await author.goto(bookPath);
      return author.getByRole('link', { name: /^Edition [0-9]+$/ }).evaluateAll(links =>
        links.map(link => new URL((link as HTMLAnchorElement).href).searchParams.get('edition')!));
    };
    const [first] = await ordered();
    assert.ok(first);
    const exact1 = editorialPath(book, first, 'inspect-the-crossing');
    const decision1 = (section?: string) => editorialPath(book, first, section);
    const locator1 = { book, edition: first };
    await call('getEditorialReview', locator1, 'scope_required');
    const signedOut = await visitor.request.get(exact1, { maxRedirects: 0 });
    assert.equal(signedOut.status(), 303);
    assert.equal(new URL(signedOut.headers().location!, origin).searchParams.get('continue'), exact1);
    await signIn(outsider, 'invitation-control', exact1, exact1);
    await expect(outsider.getByRole('heading', { name: /Record unavailable/ })).toBeVisible();

    async function rule(page: Page, frequency: 'real-time' | 'daily' | 'weekly', bookIds: string[] | null) {
      const response = await page.request.post('/work/account/notification-rules', {
        headers: { Origin: origin! }, data: { event: 'action-required', frequency, bookIds },
      });
      assert.equal(response.status(), 200, await response.text());
    }
    await rule(reviewer, 'real-time', [book]);
    await rule(author, 'daily', null);
    await rule(otherEditor, 'weekly', null);

    await author.getByRole('link', { name: 'Editorial review' }).click();
    await expect(author.getByRole('heading', { name: 'Send for review' })).toBeVisible();
    await captureMockup(author, 'editorial-assign');
    await author.getByLabel('Reviewer', { exact: true }).selectOption({ label: 'reader@treeseed.local' });
    await author.getByRole('button', { name: 'Send for review' }).click();
    await expect(author.getByText('In editorial review')).toBeVisible();
    await submitAction(author, exact1, { revision: '1', action: 'approve' }, 403);
    await submitAction(author, exact1, { revision: '0', action: 'assign' }, 409);

    await reviewer.goto('/work');
    await expect(reviewer.getByRole('region', { name: 'Review tasks' })).toContainText(title);
    await captureMockup(reviewer, 'editorial-workspace-tasks');
    await reviewer.goto('/work/account/notices');
    await reviewer.getByRole('region', { name: 'Review tasks' }).getByRole('link', { name: title + ' · Edition 1' }).click();
    await reviewer.getByRole('link', { name: 'Inspect the crossing', exact: true }).click();
    await expect(reviewer.getByText(excerpt, { exact: true })).toBeVisible();
    await expect(reviewer.getByText('Write down where an obstruction begins', { exact: false })).toHaveCount(0);
    await notification('reader@treeseed.local', subject, decision1());
    await captureMockup(reviewer, 'editorial-section');

    await reviewer.getByRole('button', { name: 'Grant review access to Robin' }).click();
    await expect(reviewer.getByRole('button', { name: 'Revoke review access for Robin' })).toBeVisible();
    const candidate = await call('getEditorialReview', locator1);
    assert.equal(candidate?.candidate.id, first);
    assert.equal(candidate?.baseline, null);
    assert.ok(Object.values(candidate!.candidate.evidence).some(item => item.excerpt === excerpt));
    await call('getEditorialReview', locator1, 'scope_required', sparrow);

    const batch = { ...locator1, request: randomUUID(), findings: [{ section: 'inspect-the-crossing', quote, text: report }] };
    const receipt = await call('recordEditorialFindings', batch);
    assert.deepEqual(await call('recordEditorialFindings', batch), receipt);
    await call('recordEditorialFindings', { ...batch, findings: [{ ...batch.findings[0], text: 'Changed finding' }] }, 'conflict');
    await call('recordEditorialFindings', { ...batch, request: randomUUID(), findings: [{ section: 'report-an-obstruction', quote, text: report }] }, 'invalid_input');
    assert.equal((await call('getEditorialReview', locator1))?.findings.filter(item => item.kind === 'agent').length, 1);

    await reviewer.reload();
    await expect(reviewer.getByText('Robin · AI agent')).toBeVisible();
    await reviewer.getByLabel('Finding or decision note').fill('Confirm the condition at the lower gate.');
    await reviewer.getByRole('button', { name: 'Add finding' }).click();
    await expect(reviewer.getByText('Confirm the condition at the lower gate.')).toBeVisible();
    await reviewer.getByRole('button', { name: 'Request revision' }).click();
    await expect(reviewer.getByRole('alert')).toContainText('Enter a note');
    await reviewer.getByLabel('Quote from this section').fill(quote);
    await reviewer.getByLabel('Finding or decision note').fill(changes);
    await reviewer.getByRole('button', { name: 'Request revision' }).click();
    await expect(reviewer.getByRole('heading', { name: 'Revision requested' })).toBeVisible();
    const daily = fixtureSql(`SELECT frequency||':'||(send_at>now())::text FROM publishing_editorial_email d
      JOIN publishing_editorial_tasks t ON t.id=d.task_id WHERE t.edition_id='${first}' AND t.kind='changes-requested';`);
    assert.equal(daily, 'daily:true');
    fixtureSql(`UPDATE publishing_editorial_email SET send_at=now() WHERE task_id IN
      (SELECT id FROM publishing_editorial_tasks WHERE edition_id='${first}' AND kind='changes-requested');`);
    await notification('admin@treeseed.local', 'Your daily TreeSeed review tasks', decision1());
    await author.goto('/work');
    await author.getByRole('region', { name: 'Review tasks' }).getByRole('link', { name: title + ' · Edition 1' }).click();
    await expect(author.getByRole('heading', { name: 'Revision requested' })).toBeVisible();
    await captureMockup(author, 'editorial-revision-requested');
    await author.getByRole('button', { name: 'Revise edition' }).click();
    await author.waitForURL(/\/work\/drafts\/[0-9a-f-]+$/);

    await submitAction(author, '/work/books', { group, book, base: first, title, markdown: bookMarkdown(revised) });
    const [second] = await ordered();
    assert.ok(second);
    assert.notEqual(second, first);
    const exact2 = editorialPath(book, second, 'inspect-the-crossing');
    const locator2 = { book, edition: second };
    await call('getEditorialReview', locator2, 'scope_required');
    await expect(author.getByText('No editorial review', { exact: true })).toBeVisible();
    await author.getByRole('link', { name: 'Editorial review' }).click();
    await expect(author.getByRole('heading', { name: 'Revision requested on edition 1' })).toBeVisible();
    await expect(author.getByRole('link', { name: 'Compare with edition 1' })).toBeVisible();
    await captureMockup(author, 'editorial-revised');
    await author.getByRole('button', { name: 'Send for review' }).click();
    await expect(author.getByText('In editorial review')).toBeVisible();
    await author.goto('/work');
    await expect(author.getByRole('region', { name: 'Review tasks' })).toHaveCount(0);

    await reviewer.goto(exact2);
    await reviewer.getByRole('button', { name: 'Grant review access to Robin' }).click();
    await expect(reviewer.getByRole('button', { name: 'Revoke review access for Robin' })).toBeVisible();
    assert.equal((await call('getEditorialReview', locator2))?.baseline?.id, first);
    await otherEditor.goto(exact2);
    await otherEditor.getByLabel('Reviewer', { exact: true }).selectOption({ label: 'account@treeseed.local' });
    await otherEditor.getByRole('button', { name: 'Change reviewer', exact: true }).click();
    await expect(otherEditor.getByText('Reviewer · account@treeseed.local')).toBeVisible();
    await call('getEditorialReview', locator2, 'scope_required');
    const weeklyQueue = `FROM publishing_editorial_email d JOIN publishing_editorial_tasks t ON t.id=d.task_id
      WHERE t.edition_id='${second}' AND d.frequency='weekly'`;
    assert.equal(fixtureSql(`SELECT (d.send_at>now())::text ${weeklyQueue}`), 'true');
    assert.equal((await reviewer.goto(exact2))?.status(), 404);

    await otherEditor.getByLabel('Reviewer', { exact: true }).selectOption({ label: 'reader@treeseed.local' });
    await otherEditor.getByRole('button', { name: 'Change reviewer', exact: true }).click();
    await expect(otherEditor.getByText('Reviewer · reader@treeseed.local')).toBeVisible();
    await call('getEditorialReview', locator2, 'grant_revoked');
    fixtureSql(`UPDATE publishing_editorial_email SET send_at=now() WHERE task_id IN (SELECT t.id ${weeklyQueue});`);
    await expect.poll(() => fixtureSql(`SELECT (d.finished_at IS NOT NULL)::text ${weeklyQueue}`)).toBe('true');
    const accountMail = await fetch(mail + '/api/v1/search?query=' + encodeURIComponent('to:account@treeseed.local'));
    assert.ok(!((await accountMail.json()).messages ?? []).some((message: { Subject: string }) =>
      message.Subject === 'Your weekly TreeSeed review tasks'));
    await reviewer.goto(exact2);
    await reviewer.getByRole('button', { name: 'Grant review access to Robin' }).click();
    await expect(reviewer.getByRole('button', { name: 'Revoke review access for Robin' })).toBeVisible();
    await reviewer.getByRole('button', { name: 'Approve edition 2' }).click();
    await expect(reviewer.getByRole('heading', { name: 'Edition 2 approved' })).toBeVisible();
    assert.equal((await call('getEditorialReview', locator2))?.status, 'approved');
    await call('recordEditorialFindings', { ...locator2, request: randomUUID(), findings: [
      { section: 'inspect-the-crossing', quote: revised, text: 'The revised guidance now matches the inspection handbook.' },
    ] });
    await reviewer.reload();
    await captureMockup(reviewer, 'editorial-approved');
    await reviewer.getByRole('button', { name: 'Revoke review access for Robin' }).click();
    await expect(reviewer.getByRole('button', { name: 'Grant review access to Robin' })).toBeVisible();
    await call('getEditorialReview', locator2, 'grant_revoked');

    const collection = (await submitAction(author, '/work/collections', {
      group, title: 'Orchard field notes', slug: 'editorial-orchard',
    })).headers().location!;
    const preview = await author.request.post(collection + '/preview', {
      headers: { Origin: origin! }, form: { editions: first },
    });
    assert.equal(preview.status(), 200);
    assert.match(await preview.text(), /Changes requested/);
    const approvePreview = await author.request.post(collection + '/preview', {
      headers: { Origin: origin! }, form: { editions: second },
    });
    assert.match(await approvePreview.text(), /Editorially approved/);
    const beforePublish = await preview.text();
    const reviewId = /name="review" value="([^"]+)"/.exec(beforePublish)?.[1];
    assert.ok(reviewId);
    const release = await submitAction(author, collection + '/publish', { review: reviewId });
    const published = await visitor.goto(release.headers().location!);
    assert.equal(published?.status(), 200);
    assert.doesNotMatch(await visitor.locator('body').innerText(), /Revision requested|AI agent|Qualify the rain advice/);
    await author.goto(decision1('inspect-the-crossing'));
    await expect(author.getByRole('heading', { name: 'Revision requested' })).toBeVisible();
    await submitAction(author, groupPath + '/members', { email: 'reader@treeseed.local', role: 'remove' });
    await call('getEditorialReview', locator1, 'scope_required');
  } finally {
    const directory = process.env.TREESEED_MOCKUP_DIRECTORY;
    if (directory) {
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, 'editorial-mcp.json'), JSON.stringify(trace, null, 2));
    }
    await Promise.all([robin.close(), sparrow.close(), browser.close()]);
  }
});
