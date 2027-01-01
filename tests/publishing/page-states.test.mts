import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, type Page } from 'playwright';
import { captureMockup } from './mockup-capture.mts';
import { fixtureSql, origin, reviewing, show, showFormResult, submitAction, withdrawFixtureRelease } from './state-fixture.mts';

const longBook = `# Field manual

Prepare the handoff for the next working group.

` + ['Intake', 'Review', 'Equipment', 'Handoff', 'Follow-up'].map(section => `## ${section}

Record the owner, the due date, and the outcome in the shared checklist. Link the exact edition used in the review.

- Review the notes from the previous session.
- Record the next action before closing the review.
`).join('\n');

async function signIn(page: Page, user: string, password = 'audit-only-password') {
  await page.goto('/auth/sign-in');
  await page.locator('#username').fill(user);
  await page.locator('#password').fill(password);
  await page.locator('#kc-login').click();
  await page.waitForURL(origin + '/work');
}

const post = async (page: Page, path: string, fields: Record<string, string>) =>
  (await submitAction(page, path, fields)).headers().location!;

async function createBook(page: Page, group: string, title: string, markdown: string, extra: Record<string, string> = {}) {
  const path = await post(page, '/work/books', { group, title, markdown, ...extra });
  await page.goto(path);
  return { path, id: path.split('/').at(-1)!, edition: await page.locator('input[name=base]').inputValue() };
}

async function stage(page: Page, collection: string, editions: string) {
  const response = await submitAction(page, collection + '/preview', { editions }, 200);
  const id = /name="review" value="([^"]+)"/.exec(await response.text())?.[1];
  assert.match(id ?? '', /^[\da-f-]{36}$/);
  return id!;
}

test('the publication catalog renders role, pagination, revision, release and notice states', { skip: !origin || !reviewing }, async () => {
  const browser = await chromium.launch();
  try {
    const admin = await browser.newPage({ baseURL: origin });
    const reader = await browser.newPage({ baseURL: origin });
    const visitor = await browser.newPage({ baseURL: origin });
    for (const page of [admin, reader, visitor]) page.setDefaultTimeout(8_000);
    await signIn(admin, 'admin');
    await signIn(reader, 'reader', process.env.TREESEED_ACCEPTANCE_MAIL_ORIGIN ? 'audit-only-replacement-password' : undefined);

    await post(admin, '/work/groups', { name: 'Field guides' });
    await show(admin, '/work', 'Workspace');
    const groupPath = (await admin.getByRole('link', { name: 'Field guides' }).getAttribute('href'))!;
    const group = groupPath.split('/').at(-1)!;
    const grant = (role: string) => post(admin, groupPath + '/members', { email: 'reader@treeseed.local', role });
    const denied = (path: string, fields: Record<string, string>, heading: RegExp, state: string, status: number) =>
      showFormResult(admin, path, fields, heading, state, status);

    await denied('/work/groups', { name: 'Field guides' }, /already has that name/, 'group-name-conflict', 409);
    await denied(groupPath + '/members', { email: 'unknown@treeseed.local', role: 'reader' },
      /sign in first/, 'group-grant-missing-account', 400);
    await grant('reader');
    const book = await createBook(admin, group, 'Field manual', longBook);
    const checklist = await createBook(admin, group, 'Shift checklist', '# Checklist\n\nRecord the current handoff.', { related: book.edition });
    await show(admin, checklist.path, 'Shift checklist', 'book-link-selected');
    await show(reader, book.path, 'Field manual', 'book-long-reader');
    const updated = await createBook(admin, group, 'Field manual', longBook.replace('## Intake', '## Start here') + '\n## Close the loop\n\nKeep the exact citation.',
      { book: book.id, base: book.edition });
    await denied('/work/books', { group, book: book.id, base: book.edition, title: 'Stale field manual', markdown: '# Stale' },
      /A newer edition exists/, 'book-stale-save', 409);
    const unchanged = await createBook(admin, group, 'Field manual', longBook.replace('## Intake', '## Start here') + '\n## Close the loop\n\nKeep the exact citation.',
      { book: book.id, base: updated.edition });
    await show(reader, book.path + '?edition=' + unchanged.edition + '&compare=' + updated.edition, 'Field manual', 'book-compare-identical');
    await show(reader, book.path + '?edition=' + book.edition + '&compare=' + unchanged.edition, 'Field manual', 'book-compare-reverse');

    const collection = await post(admin, '/work/collections', { group, title: 'Field dispatch', slug: 'field-dispatch' });
    await denied('/work/collections', { group, title: 'Another dispatch', slug: 'field-dispatch' },
      /address is already in use/, 'collection-slug-conflict', 409);
    await denied(collection + '/preview', { ['position-' + book.edition]: '2', ['position-' + checklist.edition]: '2' },
      /starting at 1/, 'collection-invalid-order', 400);
    await denied(collection + '/preview', { editions: [book.edition, updated.edition].join(',') },
      /one available edition per book/, 'collection-repeat-book', 400);
    const expired = await stage(admin, collection, book.edition);
    fixtureSql(`UPDATE publication_previews SET expires_at = now() - interval '1 second' WHERE id = '${expired}';`);
    await denied(collection + '/publish', { review: expired }, /review expired/, 'collection-review-expired', 409);
    const exact1 = await post(admin, collection + '/publish', { review: await stage(admin, collection, [checklist.edition, book.edition].join(',')) });
    const exact2 = await post(admin, collection + '/publish', { review: await stage(admin, collection, unchanged.edition) });
    await show(visitor, exact1, 'Field dispatch', 'release-earlier-after-update');
    await show(visitor, exact2, 'Field dispatch', 'release-current-new-edition');
    await show(admin, collection + '?tab=history', 'Field dispatch', 'collection-history-multiple');
    await withdrawFixtureRelease(admin, collection!, exact2.split('/').at(-1)!);
    await show(admin, collection + '?tab=history', 'Field dispatch', 'collection-history-mixed');
    await show(visitor, '/read/field-dispatch', /Release unavailable/, undefined, 404);
    await show(visitor, exact1, 'Field dispatch');
    await reader.goto('/work/account/notices');
    await reader.getByText('Withdrawn · Field dispatch').waitFor();
    await captureMockup(reader, 'notices-all-topics');
    await reader.goto('/work/account#notice-preferences');
    await reader.waitForURL('**/work/account?tab=notifications#notice-preferences');
    await reader.getByLabel('Withdrawn releases').uncheck();
    await reader.getByRole('button', { name: 'Save preferences' }).click();
    await reader.getByText('Preferences saved.').waitFor();
    await captureMockup(reader, 'notices-preferences-saved');
    await reader.goto('/work/account/notices');
    assert.equal(await reader.getByText('Withdrawn · Field dispatch').count(), 0);
    await captureMockup(reader, 'notices-filtered-by-preference');

    for (let number = 1; number <= 21; number++) {
      const suffix = String(number).padStart(2, '0');
      await post(admin, '/work/books', { group, title: 'Field index ' + suffix, markdown: '# Field index\n\nSearch fixture.' });
      const item = await post(admin, '/work/collections', { group, title: 'Reading shelf ' + suffix, slug: 'reading-shelf-' + suffix });
      await post(admin, item + '/publish', { review: await stage(admin, item, book.edition) });
    }
    const privateSearch = '/work/search?q=Field+index&group=' + group;
    await show(reader, privateSearch, 'Search books', 'workspace-search-many');
    const next = reader.getByRole('link', { name: 'Next page' });
    const oldPage = new URL((await next.getAttribute('href'))!, reader.url());
    await next.click();
    await reader.getByRole('link', { name: 'Field index 21' }).waitFor();
    await captureMockup(reader, 'workspace-search-next');
    const publicSearch = '/?q=Reading+shelf';
    await show(visitor, publicSearch, 'Published collections', 'library-search-many');
    await visitor.getByRole('link', { name: 'Next page' }).click();
    await visitor.getByRole('heading', { name: 'Reading shelf 21' }).waitFor();
    await captureMockup(visitor, 'library-search-next');
    const wrongPage = new URL(visitor.url());
    wrongPage.searchParams.set('q', 'different');
    await show(visitor, wrongPage.href, /does not match the current filters/, 'library-cursor-mismatch', 400);

    await grant('remove');
    await show(reader, book.path + '?edition=' + book.edition, /Record unavailable/, 'book-access-removed', 404);
    await show(reader, oldPage.href, /Working group unavailable/, 'workspace-search-group-removed', 404);
    await show(reader, '/work/transfers', 'Import and export', 'transfer-no-access');
  } finally {
    await browser.close();
  }
});
