import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { expect } from '@playwright/test';
import { chromium, type Page } from 'playwright';
import { evidencePlacements } from '../../packages/knowledge/src/evidence-links.ts';
import type { BookDraft, DraftEdition } from '../../packages/knowledge/src/publishing-drafts.ts';
import type { ReleaseArtifact, ReleaseReceipt } from '../../packages/publication/src/collection-release-contract.ts';
import type { ArchiveFile, RestoreDestination, RestoreMode } from '../../packages/publication/src/publishing-restore-contract.ts';
import { byteChunk } from '../../packages/publication/src/publishing-restore-contract.ts';
import { captureMockup } from './mockup-capture.mts';
import { fixtureSql, holdBackupWorker, origin, submitAction } from './state-fixture.mts';

const stage = process.env.TREESEED_PRESERVATION_STAGE ?? 'source';
const provider = process.env.TREESEED_ACCEPTANCE_IDENTITY_ORIGIN;
const directory = process.env.TREESEED_TRANSFER_FIXTURES;
const evidenceDirectory = process.env.TREESEED_MOCKUP_DIRECTORY;
const transfers = '/work/transfers';
const bytes = Buffer.from('Before reopening the orchard, document the condition of the trail.\n'.repeat(5200));
const hash = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const excerpt = 'Check the slope above the walking path before it reopens.';
const secret = 'Private notes on the staff schedule.';
const privateExcerpt = 'The caretaker keeps a separate record of the early inspection.';
const planningNote = 'Ask the caretaker where seasonal closures begin.';
const updatedExcerpt = 'Use the revised inspection guidance for next season.';
const updatedFile = 'Revised checklist for the next release.';
const chapter = 'Walk the orchard';
const firstSection = 'Check the orchard';
const secondSection = 'Record the inspection';
const title = 'Orchard field guide';

async function signIn(page: Page, username: string) {
  await page.goto('/auth/sign-in');
  await page.locator('#username').fill(username);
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
  const client = new Client({ name: 'preservation-audit', version: '1' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin), {
    requestInit: { headers: { Authorization: 'Bearer ' + access_token } },
  }));
  return client;
}

type Backup = { job: string; state: string; file?: ArchiveFile };
type Review = { review: string; path: string; digest: string; status: string };
type Expected = {
  destination: string; exact: string; edition: string; group: string; book: string; file: string; privateFile: string; sha256: string;
  draft: string; exportId: string; section: string; artifactManifest: ReleaseArtifact[];
  publishedResource: unknown; laterFile: string; source: string;
};

type ReleasePreview = { preview: string; digest: string; path: string; artifacts: ReleaseArtifact[]; status: string };

const exactResource = (release: string) => 'treeseed://collections/orchard-safety/releases/' + release;

test('preservation · ' + stage, { skip: !origin || !provider || !directory }, async () => {
  const browser = await chromium.launch();
  const [admin, ordinary, visitor] = await Promise.all(Array.from({ length: 3 }, () => browser.newPage({ baseURL: origin })));
  const [robin, sparrow] = await Promise.all([connect('audit-robin'),connect('audit-sparrow')]);
  const log: object[] = [];
  async function tool<T = Review>(name: string, args: Record<string,unknown>, problem?: string, client = robin): Promise<T> {
    const reply = await client.callTool({ name, arguments: args });
    const parsed = reply.structuredContent as { ok: boolean; result: T; problem?: { code: string } };
    log.push({ name, input: Object.fromEntries(Object.entries(args).map(([key,val]) => [key,key === 'data' ? '[archive bytes]' : val])),
      result: name === 'readKnowledgeArchive' && parsed.result ? { file: (parsed.result as { file?: unknown }).file } : parsed });
    assert.equal(problem ? parsed.problem?.code : parsed.ok, problem ?? true, JSON.stringify(reply.structuredContent).slice(0,1000));
    return parsed.result;
  }
  async function upload(data: Buffer) {
    const archive = randomUUID();
    let offset = 0;
    while (offset < data.length) {
      const chunk = data.subarray(offset, offset + byteChunk);
      const args = { archive, offset, totalBytes: data.length, data: chunk.toString('base64') };
      assert.equal((await tool<{receivedBytes: number}>('uploadKnowledgeArchive',args)).receivedBytes, offset + chunk.length);
      if (!offset) assert.equal((await tool<{receivedBytes: number}>('uploadKnowledgeArchive',args)).receivedBytes, chunk.length);
      offset += chunk.length;
    }
    return archive;
  }
  async function readArchive(file: ArchiveFile) {
    const portions: Buffer[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const chunk: { data: string; nextOffset: number | null } = await tool('readKnowledgeArchive',{ archive: file.archive, offset });
      portions.push(Buffer.from(chunk.data,'base64'));
      offset = chunk.nextOffset;
    }
    const data = Buffer.concat(portions);
    assert.equal(data.length,file.bytes);
    assert.equal(hash(data),file.sha256);
    return data;
  }

  try {
    await signIn(admin,'admin');
    await tool('getKnowledgeRestoreDestination',{},'scope_required');
    await admin.goto(transfers + '?tab=backup');
    for (const name of ['Robin','Sparrow']) {
      await admin.getByRole('button',{ name: 'Grant preservation access to ' + name }).click();
      await expect(admin.getByRole('button',{ name: 'Revoke preservation access for ' + name })).toBeVisible();
    }
    const destination = await tool<RestoreDestination>('getKnowledgeRestoreDestination',{});
    assert.equal(destination.empty,true);
    if (stage === 'source') {
      await signIn(ordinary,'reader');
      await submitAction(admin,'/work/groups',{ name: 'Orchard publishers' });
      await admin.goto('/work');
      const group = (await admin.getByRole('link',{ name: 'Orchard publishers' }).getAttribute('href'))!;
      const groupId = group.split('/').at(-1)!;
      await submitAction(admin,group + '/members',{ email: 'reader@treeseed.local',role: 'editor' });

      async function evidence(payload: object, file?: { name: string; mimeType: string; buffer: Buffer }) {
        const reply = await admin.request.post(group + '/evidence',{ headers: { Origin: origin! },
          multipart: { payload: JSON.stringify(payload), ...(file && { file }) } });
        assert.equal(reply.status(),200,await reply.text());
        return reply.json() as Promise<{ id: string; revision: string }>;
      }
      const files = await evidence({ type: 'file', title: 'Orchard checklist', share: true },
        { name: 'orchard-checklist.txt', mimeType: 'text/plain', buffer: bytes });
      const privateFile = await evidence({ type: 'file', title: 'Crew schedule' },
        { name: 'crew-schedule.txt', mimeType: 'text/plain', buffer: Buffer.from(secret) });
      const source = await evidence({ type: 'source', sourceKind: 'website',title: 'Trail safety manual',original: 'https://example.org/manual' });
      const passage = await evidence({ type: 'passage',source: source.id,location: 'Slopes',excerpt,publicExcerpt: true });
      const staffPassage = await evidence({ type: 'passage',source: source.id,location: 'Staff handoff',excerpt: privateExcerpt });

      await admin.goto(group);
      await admin.getByRole('button',{ name: 'New book',exact: true }).click();
      await expect(admin.getByRole('heading',{ name: 'Table of contents' })).toBeVisible();
      const draftPath = new URL(admin.url()).pathname;
      const candidateDraft = draftPath.split('/').at(-1)!;
      assert.equal((await ordinary.request.get(draftPath)).status(),404);
      await tool('getBookDraft',{ draft: candidateDraft },'scope_required');
      await admin.getByRole('button',{ name: 'Edit book title' }).click();
      await admin.getByRole('textbox',{ name: 'Book title',exact: true }).fill(title);
      await admin.getByRole('textbox',{ name: 'Book title',exact: true }).press('Enter');
      await admin.getByRole('button',{ name: 'Add chapter',exact: true }).click();
      await admin.getByLabel('Chapter name').fill(chapter);
      await admin.getByRole('button',{ name: 'Add section to ' + chapter }).click();
      await admin.getByLabel('Section name').fill(firstSection);
      await admin.getByRole('textbox',{ name: 'Planning notes' }).fill(planningNote);
      await admin.getByRole('button',{ name: 'Add section to ' + chapter }).click();
      await admin.getByLabel('Section name').fill(secondSection);
      await admin.getByRole('button',{ name: 'Save section' }).click();
      await expect(admin.getByText('Draft saved.')).toBeVisible();
      await captureMockup(admin,'preservation-draft-outline');
      await admin.getByLabel('Include the working group’s sources and media').check();
      await admin.getByRole('button',{ name: 'Grant Robin 24-hour access' }).click();
      await expect(admin.getByText('Draft access granted.')).toBeVisible();

      let working = await tool<BookDraft>('getBookDraft',{ draft: candidateDraft });
      const [enter, report] = working.outline.chapters[0]!.sections;
      assert.equal(enter?.notes,planningNote);
      assert.equal(report?.title,secondSection);
      enter!.markdown = 'Walk the lower path with an experienced volunteer before opening the gate.';
      report!.markdown = 'Write the result next to the gate log. Leave a handoff for the next volunteer.';
      working = await tool<BookDraft>('saveBookDraft',{ draft: candidateDraft, revision: working.revision, outline: working.outline });
      const pins = [
        { section: enter!.id, item: { revision: files.revision,label: 'Orchard checklist' } },
        { section: report!.id, item: { revision: privateFile.revision,label: 'Crew schedule' } },
        { section: enter!.id, item: { revision: passage.revision,sourceRevision: source.revision,label: 'Trail guidance' } },
        { section: report!.id, item: { revision: staffPassage.revision,sourceRevision: source.revision,label: 'Staff handoff' } },
      ];
      for (const pin of pins) {
        working = await tool<BookDraft>('changeDraftSectionEvidence',{
          draft: candidateDraft,revision: working.revision,action: 'insert',...pin,
        });
      }
      const pinned = working.outline.chapters.flatMap(item => item.sections.flatMap(section => evidencePlacements(section.markdown)));
      assert.deepEqual(new Set(pinned.map(item => item.revision)),new Set(pins.map(pin => pin.item.revision)));
      await admin.goto(draftPath + '/preview?revision=' + working.revision);
      await expect(admin.getByRole('link',{ name: 'Orchard checklist',exact: true })).toBeVisible();
      await expect(admin.getByRole('link',{ name: 'Crew schedule',exact: true })).toBeVisible();
      await expect(admin.getByText(privateExcerpt,{ exact: true })).toBeVisible();
      await expect(admin.getByText(planningNote,{ exact: true })).toHaveCount(0);
      await captureMockup(admin,'preservation-draft-reader');

      const savedEdition = await tool<DraftEdition>('saveBookDraftEdition',{ draft: candidateDraft, revision: working.revision });
      assert.deepEqual(await tool<DraftEdition>('saveBookDraftEdition',{ draft: candidateDraft, revision: working.revision }),savedEdition);
      const { edition, path: book } = savedEdition;
      const section = 'edition-' + edition + '-' + enter!.id;
      await admin.goto(book);
      await expect(admin.locator('#' + section)).toBeVisible();
      const ordinaryDraft = (await submitAction(ordinary,'/work/drafts',{ group: groupId,book: savedEdition.book, base: edition })).headers().location!;
      const collection = (await submitAction(admin,'/work/collections',{ group: groupId,title: 'Orchard safety guide',slug: 'orchard-safety' })).headers().location!;
      const collectionId = collection.split('/').at(-1)!;
      const prepare = { id: collectionId, revision: 1, request: randomUUID() };
      await tool('stageReleasePreview',prepare,'scope_required');
      await admin.goto(collection);
      await admin.getByRole('button',{ name: 'Grant proposal access to Robin' }).click();
      await expect(admin.getByRole('button',{ name: 'Revoke proposal access for Robin' })).toBeVisible();
      const candidate = await tool<{ saved: { revision: number } }>('saveCollectionProposal',{
        id: collectionId,request: randomUUID(),proposal: { revision: 0,base: null,editions: [edition] },
      });
      assert.equal(candidate.saved.revision,1);
      const ready = await tool<ReleasePreview>('stageReleasePreview',prepare);
      const binding = { id: collectionId,review: ready.preview,digest: ready.digest };
      assert.equal((await tool<ReleasePreview>('requestReleaseApproval',binding)).status,'pending');
      await tool('publishApprovedRelease',binding,'approval_required');
      await submitAction(ordinary,ready.path,{ decision: 'approve',digest: ready.digest },403);
      await submitAction(admin,ready.path,{ decision: 'approve',digest: 'f'.repeat(64) },409);
      await admin.goto(ready.path);
      const previewText = await admin.locator('.release-book').innerText();
      const previewMd = await (await admin.request.get(ready.path + '/download')).body();
      const previewXml = await (await admin.request.get(ready.path + '/download.xml')).body();
      assert.deepEqual(await (await admin.request.get(ready.path + '/media/' + files.revision)).body(),bytes);
      assert.equal((await admin.request.get(ready.path + '/media/' + privateFile.revision)).status(),404);
      await expect(admin.getByText(excerpt,{ exact: true })).toBeVisible();
      await expect(admin.getByText(privateExcerpt,{ exact: true })).toHaveCount(0);
      await captureMockup(admin,'preservation-release-approval');

      await admin.getByRole('button',{ name: 'Approve this exact release' }).click();
      await expect(admin.getByText('Approved. The agent can publish this exact release.')).toBeVisible();
      assert.equal((await tool<ReleasePreview>('getApprovalStatus',{ id: collectionId,review: ready.preview })).status,'approved');
      const later = await evidence({ type: 'file', title: 'Updated orchard checklist', share: true },
        { name: 'orchard-checklist-next.txt',mimeType: 'text/plain',buffer: Buffer.from(updatedFile) });
      const newerPassage = await evidence({ type: 'passage',id: passage.id,revision: passage.revision,
        location: 'Slopes',excerpt: updatedExcerpt,publicExcerpt: true });
      assert.notEqual(newerPassage.revision,passage.revision);
      await tool('publishApprovedRelease',{ ...binding,digest: 'a'.repeat(64) },'approval_binding_mismatch');
      const live = await tool<ReleaseReceipt>('publishApprovedRelease',binding);
      assert.deepEqual(await tool<ReleaseReceipt>('publishApprovedRelease',binding),live);
      const verification = await tool<{ artifacts: ReleaseArtifact[] }>('verifyPublishedArtifacts',{
        id: collectionId,review: ready.preview,
      });
      assert.deepEqual(verification.artifacts,ready.artifacts);
      const exact = live.path;
      const release = live.id;
      assert.deepEqual(await (await visitor.request.get(exact + '/download')).body(),previewMd);
      assert.deepEqual(await (await visitor.request.get(exact + '/download.xml')).body(),previewXml);
      assert.equal((await visitor.request.get(exact + '/media/' + later.revision)).status(),404);
      await visitor.goto(exact);
      assert.equal(await visitor.locator('.release-book').innerText(),previewText);
      await expect(visitor.getByText(updatedExcerpt)).toHaveCount(0);
      await captureMockup(visitor,'preservation-release-reader');
      const publishedResource = await robin.readResource({ uri: exactResource(release) });
      for (const privateValue of [secret,privateExcerpt,planningNote,privateFile.revision]) {
        assert.ok(!JSON.stringify(publishedResource).includes(privateValue));
      }

      const proposal = await admin.request.post(collection + '/proposal-data', {
        headers: { Origin: origin! }, data: { action: 'save',proposal: { revision: 1,
          base: { id: release,withdrawn: false },editions: [edition],note: 'Prepare the next season.' } },
      });
      assert.equal(proposal.status(),200,await proposal.text());
      assert.equal((await proposal.json()).saved.revision,2);
      await submitAction(admin,'/work/branding',{ revision: '1',collection: 'orchard-safety' });
      await admin.goto(new URL(book,origin).pathname + '/review?edition=' + edition);
      await admin.getByLabel('Reviewer',{ exact: true }).selectOption({ label: 'reader@treeseed.local' });
      await admin.getByRole('button',{ name: 'Send for review' }).click();
      await expect(admin.getByText('In editorial review')).toBeVisible();
      await ordinary.goto(exact + '#' + section);
      await ordinary.getByRole('button',{ name: 'Save reference' }).click();
      await expect(ordinary.getByRole('status').filter({ hasText: /saved/i })).toBeVisible();

      const exp = await tool<ArchiveFile>('exportExactRelease',{ collection: collection.split('/').at(-1)!,release,request: randomUUID() });
      const xml = await readArchive(exp);
      assert.match(xml.toString(),/pinned_evidence/);
      assert.match(xml.toString(),/crew-schedule/);
      assert.equal((await tool<ArchiveFile>('verifyKnowledgeArchive',{ archive: exp.archive })).sha256,exp.sha256);
      await admin.goto(transfers + '/' + exp.archive + '/preview');
      await expect(admin.getByText('Files',{ exact: true })).toBeVisible();
      await expect(admin.getByText(exp.archive,{ exact: true })).toHaveCount(0);
      await captureMockup(admin,'preservation-portable-export');
      const imported = await admin.request.post(transfers, { headers: { Origin: origin! }, maxRedirects: 0,
        multipart: { action: 'review',group: groupId,file: { name: 'orchard.xml',mimeType: 'application/xml',buffer: xml } } });
      assert.equal(imported.status(),303,await imported.text());
      await admin.goto(imported.headers().location!);
      await admin.getByRole('button',{ name: 'Import editions' }).click();
      await admin.getByRole('link',{ name: 'Open imported book' }).click();
      const importedFile = (await admin.getByRole('link',{ name: 'Orchard checklist', exact: true }).getAttribute('href'))!;
      assert.notEqual(importedFile,'/work/media/' + files.revision);
      assert.deepEqual(await (await admin.request.get(importedFile)).body(),bytes);

      const key = randomUUID();
      const started = await holdBackupWorker(async () => {
        const queued = await tool<Backup>('queueKnowledgeBackup',{ request: key });
        assert.equal((await tool<Backup>('queueKnowledgeBackup',{ request: key })).job,queued.job);
        await admin.goto(transfers + '?backup=' + queued.job);
        await expect(admin.getByRole('heading',{ name: 'Queued',exact: true })).toBeVisible();
        await captureMockup(admin,'preservation-backup-queued');
        return queued;
      });
      await expect.poll(async () => (await tool<Backup>('getKnowledgeBackup',{ job: started.job })).state,{ timeout: 20000 }).toBe('ready');
      const saved = (await tool<Backup>('getKnowledgeBackup',{ job: started.job })).file!;
      const archive = await readArchive(saved);
      assert.equal((await tool<ArchiveFile>('verifyKnowledgeArchive',{ archive: saved.archive })).sha256,saved.sha256);
      await admin.goto(transfers + '?backup=' + started.job);
      await expect(admin.getByRole('heading',{ name: 'Ready',exact: true })).toBeVisible();
      await captureMockup(admin,'preservation-backup-ready');
      await holdBackupWorker(async () => {
        const failed = await tool<Backup>('queueKnowledgeBackup',{ request: randomUUID() });
        assert.match(failed.job,/^xml_backup_[a-f0-9-]{36}$/);
        fixtureSql(`UPDATE knowledge_xml_backup_jobs SET state='creating',started_at=clock_timestamp() WHERE id='${failed.job}'`);
        await admin.goto(transfers + '?backup=' + failed.job);
        await expect(admin.getByRole('heading',{ name: 'Creating',exact: true })).toBeVisible();
        await captureMockup(admin,'preservation-backup-creating');
        fixtureSql(`UPDATE knowledge_xml_backup_jobs SET state='failed',
          problem='{"code":"backup_failed","message":"A saved file could not be read."}' WHERE id='${failed.job}'`);
        await admin.reload();
        await expect(admin.getByRole('heading',{ name: 'Failed',exact: true })).toBeVisible();
        await captureMockup(admin,'preservation-backup-failed');
        assert.equal((await admin.request.get(transfers + '?latest=backup',{ maxRedirects: 0 })).headers().location,
          transfers + '?download=' + saved.archive);
      });
      const uploaded = await upload(archive);
      await tool('stageKnowledgeRestore',{ archive: uploaded,sha256: saved.sha256,mode: 'recovery',
        destination: destination.id,request: randomUUID() },'conflict');

      const expected: Expected = { destination: destination.id,exact,edition,group,book,file: files.revision,
        privateFile: privateFile.revision,sha256: saved.sha256,draft: ordinaryDraft,exportId: exp.archive,
        section,artifactManifest: ready.artifacts,publishedResource,laterFile: later.revision,source: source.id };
      await writeFile(join(directory!,'publishing-backup.xml'),archive);
      await writeFile(join(directory!,'publishing-expected.json'),JSON.stringify(expected));
      return;
    }

    const expected = JSON.parse(await readFile(join(directory!,'publishing-expected.json'),'utf8')) as Expected;
    assert.notEqual(destination.id,expected.destination);
    const archive = await upload(await readFile(join(directory!,'publishing-backup.xml')));
    const input = { archive,sha256: expected.sha256,mode: stage as RestoreMode,destination: destination.id,request: randomUUID() };
    await tool('stageKnowledgeRestore',{ ...input,destination: expected.destination },'conflict');
    await tool('stageKnowledgeRestore',{ ...input,sha256: '0'.repeat(64) },'approval_binding_mismatch');
    const review = await tool('stageKnowledgeRestore',input);
    assert.equal((await tool('stageKnowledgeRestore',input)).review,review.review);
    const commit = { review: review.review,digest: review.digest };
    await tool('getKnowledgeRestoreStatus',{ review: review.review },'not_found',sparrow);
    await tool('commitKnowledgeRestore',commit,'approval_required');
    await tool('stageKnowledgeRestore',{ ...input,mode: stage === 'recovery' ? 'test-copy' : 'recovery' },'conflict');
    await submitAction(admin,review.path,{ decision: 'approve',digest: 'f'.repeat(64) },409);
    await admin.goto(transfers + '?tab=backup');
    await admin.getByRole('link',{ name: /Review Robin’s/ }).click();
    await captureMockup(admin,'preservation-approve-' + stage);
    await admin.getByRole('button',{ name: 'Approve this exact restore' }).click();
    await expect(admin.getByText('Approved. The agent can restore this exact archive.')).toBeVisible();
    await tool('commitKnowledgeRestore',{ ...commit,digest: 'a'.repeat(64) },'approval_binding_mismatch');
    const result = await tool('commitKnowledgeRestore',commit);
    assert.deepEqual(await tool('commitKnowledgeRestore',commit),result);
    assert.deepEqual(await tool('verifyKnowledgeRestore',{ review: review.review }),result);
    assert.equal((await tool<RestoreDestination>('getKnowledgeRestoreDestination',{})).empty,false);
    await admin.goto(review.path);
    await expect(admin.getByText('Restore complete.')).toBeVisible();
    await captureMockup(admin,'preservation-complete-' + stage);
    assert.equal((await admin.request.get(transfers + '?download=' + expected.exportId)).status(),200);
    assert.deepEqual(await (await admin.request.get('/work/media/' + expected.file)).body(),bytes);
    assert.equal(await (await admin.request.get('/work/media/' + expected.privateFile)).text(),secret);
    assert.equal(await (await admin.request.get('/work/media/' + expected.laterFile)).text(),updatedFile);
    assert.equal(fixtureSql('SELECT unnest(slugs) FROM publishing_homepage_collections'),'orchard-safety');
    assert.equal(fixtureSql("SELECT note FROM publishing_collection_proposals WHERE note='Prepare the next season.'"),'Prepare the next season.');
    assert.equal(fixtureSql("SELECT count(*) FROM publishing_restored_ownership WHERE kind='editorial'"),'1');
    if (stage === 'test-copy') {
      for (const path of [expected.exact,expected.exact + '/download.xml',expected.exact + '/media/' + expected.file,
        '/api/v1/collections/orchard-safety/releases/' + expected.exact.split('/').at(-1)]) {
        assert.equal((await visitor.request.get(path)).status(),404,path);
      }
      await assert.rejects(robin.readResource({ uri: exactResource(expected.exact.split('/').at(-1)!) }));
      assert.equal(fixtureSql("SELECT count(*) FROM publishing_restored_ownership WHERE kind='draft'"), '1');
      return;
    }
    for (const artifact of expected.artifactManifest) {
      const response = await visitor.request.get(artifact.path);
      assert.equal(response.status(),200,artifact.path);
      const recoveredBytes = await response.body();
      assert.equal(recoveredBytes.length,artifact.bytes);
      assert.equal(hash(recoveredBytes),artifact.sha256,artifact.path);
    }
    const readback = await robin.readResource({ uri: exactResource(expected.exact.split('/').at(-1)!) });
    assert.deepEqual(readback,expected.publishedResource);
    await visitor.goto(expected.exact + '#' + expected.section);
    await expect(visitor.locator('#' + expected.section)).toBeVisible();
    await expect(visitor.getByText(excerpt,{ exact: true })).toBeVisible();
    await expect(visitor.getByText(privateExcerpt)).toHaveCount(0);
    await expect(visitor.getByText(updatedExcerpt)).toHaveCount(0);
    assert.equal((await visitor.request.get(expected.exact + '/media/' + expected.privateFile)).status(),404);
    assert.equal((await visitor.request.get(expected.exact + '/media/' + expected.laterFile)).status(),404);
    await captureMockup(visitor,'preservation-recovered-reader');
    await signIn(ordinary,'reader');
    await expect(ordinary.getByRole('region',{ name: 'Review tasks' })).toContainText(title);
    assert.equal((await ordinary.request.get(expected.draft)).status(),200);
    await ordinary.goto(expected.group + '/sources/' + expected.source);
    const backlink = ordinary.locator('a[href="' + expected.book + '#' + expected.section + '"]');
    await expect(backlink).toHaveText(firstSection);
    await ordinary.goto('/work/research');
    const savedPassageUrl = new URL(expected.exact + '#' + expected.section,origin).href;
    await expect(ordinary.getByRole('link',{ name: firstSection,exact: true })).toHaveAttribute('href',savedPassageUrl);
  } finally {
    if (evidenceDirectory) await writeFile(join(evidenceDirectory,'preservation-' + stage + '-mcp.json'),JSON.stringify(log,null,2));
    await Promise.all([robin.close(),sparrow.close(),browser.close()]);
  }
});
