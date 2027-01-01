import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { expect } from '@playwright/test';
import { chromium, type Page } from 'playwright';
import { parse } from 'yaml';
import { compileSchema, loadContracts } from '../../packages/sdk/src/contracts.ts';
import { captureMockup } from './mockup-capture.mts';
import { origin, submitAction, withdrawFixtureRelease } from './state-fixture.mts';

const contracts = loadContracts(name => parse(readFileSync(new URL('../../docs/' + name, import.meta.url), 'utf8')));
const fieldChapters = `

## Arrival and orientation

Start at the stone gate. The map beside the notice board marks the north orchard, the propagation beds and the path to the tool shed. Read the map before choosing a route so the group stays clear of the work tracks.

## Checking irrigation

Walk the irrigation line from the tap to the last bed. Look for standing water beside each joint and note which beds received water overnight. Report a leak to the garden lead before extending the watering schedule.

## Recording growth

Use the same route on every visit. For each tree, measure the newest shoot on the branch with the blue marker. Record the reading and the time so the next team can compare observations at the same stage of the season.

## Preparing for visitors

Meet visitors at the gate and name the two accessible short loops. Stop at the pollinator bed before continuing to the older trees. Describe what the team can see today and point out which seasonal observations are still being collected.

## Leaving the orchard

Return the notebook to the cabinet and hang the gate key on the numbered board. Record any tools that need attention and hand the next team a short list of observations that require a second look.
`;

async function signIn(page: Page, user: string) {
  await page.goto('/auth/sign-in');
  await page.locator('#username').fill(user);
  await page.locator('#password').fill('audit-only-password');
  await page.locator('#kc-login').click();
  await page.waitForURL(origin + '/work');
}

async function publish(page: Page, collection: string, edition: string) {
  const preview = await page.request.post(collection + '/preview', {
    form: { editions: edition }, headers: { Origin: origin! },
  });
  assert.equal(preview.status(), 200, await preview.text());
  const review = /name="review" value="([^"]+)"/.exec(await preview.text())?.[1];
  assert.ok(review);
  return (await submitAction(page, collection + '/publish', { review })).headers().location;
}

test('both homes lead to exact passages, saved references, and the selected featured collections', { skip: !origin }, async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ baseURL: origin, permissions: ['clipboard-read', 'clipboard-write'] });
  const admin = await context.newPage();
  const readerContext = await browser.newContext({ baseURL: origin });
  const reader = await readerContext.newPage();
  const visitorContext = await browser.newContext({ baseURL: origin, permissions: ['clipboard-read', 'clipboard-write'], viewport: { width: 390, height: 844 } });
  const visitor = await visitorContext.newPage();
  const mcp = new Client({ name: 'treeseed-reader-audit', version: '1' }, {
    versionNegotiation: { mode: { pin: '2026-07-28' } },
  });
  try {
    await Promise.all([signIn(admin, 'admin'), signIn(reader, 'reader')]);
    await submitAction(admin, '/work/groups', { name: 'Orchard field station' });
    await admin.goto('/work');
    const groupPath = (await admin.getByRole('link', { name: 'Orchard field station' }).getAttribute('href'))!;
    const group = groupPath.split('/').at(-1)!;
    await submitAction(admin, groupPath + '/members', { email: 'reader@treeseed.local', role: 'reader' });
    const bookPath = (await submitAction(admin, '/work/books', {
      title: 'Orchard season handbook', group,
      markdown: '# Field season\n\n## Soil and water\n\nThe first review compared a **mulch** moisture check with direct observation.\n\n## Shelter\n\nRecord afternoon shade under the older trees.\n\n## Next visit\n\nBring the field notebook.' + fieldChapters,
    })).headers().location;
    await admin.goto(bookPath);
    const first = await admin.locator('input[name=base]').inputValue();
    const collection = (await submitAction(admin, '/work/collections', {
      title: 'Orchard field guides', slug: 'orchard-field-guides', group,
    })).headers().location;
    const release1 = await publish(admin, collection, first);
    await submitAction(admin, '/work/books', {
      title: 'Orchard season handbook', group, book: bookPath.split('/').at(-1)!, base: first,
      markdown: '# Field season\n\n## Soil and water\n\nUse the updated mulch moisture check before the mid-morning rounds.\n\n## Shelter\n\nWalk the northern edge.\n\n## Next visit\n\nCheck the trail markers.' + fieldChapters,
    });
    await admin.goto(bookPath);
    const latest = await admin.locator('input[name=base]').inputValue();
    const release2 = await publish(admin, collection, latest);
    const orientation = (await submitAction(admin, '/work/books', {
      title: 'Volunteer orientation', group, markdown: '# Orientation\n\nStart by reviewing the two accessible routes.',
    })).headers().location;
    await admin.goto(orientation);
    const orientationEdition = await admin.locator('input[name=base]').inputValue();
    for (const [title, slug] of [['Garden orientation', 'garden-orientation'], ['Field station training', 'field-station-training']]) {
      const shelf = (await submitAction(admin, '/work/collections', { title: title!, slug: slug!, group })).headers().location;
      await publish(admin, shelf, orientationEdition);
    }
    await submitAction(admin, '/work/books', {
      title: 'Private orchard notes', group, markdown: '# Planning\n\nUnpublished cranberry watchlist.',
    });

    await visitor.goto('/');
    await captureMockup(visitor, 'discovery-public-home');
    await admin.goto('/work/branding');
    const settings = admin.getByRole('heading', { name: 'Homepage collections', exact: true });
    await expect(settings).toBeVisible();
    const revision = await admin.locator('#homepage-collections input[name=revision]').inputValue();
    await admin.getByRole('checkbox', { name: 'Field station training' }).check();
    await admin.getByRole('checkbox', { name: 'Orchard field guides' }).check();
    const orchardHandle = admin.getByRole('button', { name: 'Reorder Orchard field guides' });
    const trainingHandle = admin.getByRole('button', { name: 'Reorder Field station training' });
    await orchardHandle.focus();
    await orchardHandle.press('ArrowUp');
    await expect(admin.getByRole('list', { name: 'Homepage collection order' }).getByRole('listitem').nth(1)).toContainText('Orchard');
    await orchardHandle.dragTo(trainingHandle, { targetPosition: { x: 12, y: 4 } });
    await expect(admin.getByRole('list', { name: 'Homepage collection order' }).getByRole('listitem').first()).toContainText('Orchard');
    await captureMockup(admin, 'discovery-homepage-settings');
    await admin.getByRole('button', { name: 'Save homepage collections' }).click();
    await expect(admin.getByRole('status')).toHaveText('Homepage collections saved.');
    await submitAction(admin, '/work/branding', { revision }, 409);
    await submitAction(reader, '/work/branding', { revision }, 403);

    await visitor.goto('/');
    await expect(visitor.locator('.collection-card h2')).toHaveText(['Orchard field guides', 'Field station training']);
    await captureMockup(visitor, 'discovery-featured-home');
    await visitor.getByRole('link', { name: 'Browse all collections' }).click();
    await expect(visitor.locator('.collection-card h2')).toHaveText(['Field station training', 'Garden orientation', 'Orchard field guides']);
    await visitor.getByRole('searchbox', { name: 'Search knowledge' }).fill('Garden orientation');
    await visitor.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(visitor.getByRole('link', { name: /Garden orientation/ })).toBeVisible();
    await visitor.getByRole('searchbox', { name: 'Search knowledge' }).fill('mulch moisture check');
    await visitor.getByRole('button', { name: 'Search', exact: true }).click();
    const publicResult = visitor.getByRole('link', { name: 'Orchard season handbook', exact: true });
    const passage = await publicResult.getAttribute('href');
    assert.equal(passage, release2 + '#edition-' + latest + '-soil-and-water');
    await captureMockup(visitor, 'discovery-public-result');
    await publicResult.click();
    await visitor.waitForURL(origin + passage);
    await expect(visitor.getByRole('heading', { name: 'Soil and water' })).toBeVisible();
    await captureMockup(visitor, 'discovery-exact-public-reader');

    await visitor.goto('/read/orchard-field-guides');
    await visitor.getByLabel('Go to section').selectOption('edition-' + latest + '-soil-and-water');
    await visitor.waitForURL(origin + '/read/orchard-field-guides#edition-' + latest + '-soil-and-water');
    await visitor.getByRole('button', { name: 'Cite', exact: true }).click();
    const citation = visitor.getByRole('dialog', { name: 'Cite what you read' });
    const citationText = await citation.getByRole('textbox', { name: 'Citation' }).inputValue();
    assert.match(citationText, /Soil and water.*Orchard season handbook, edition 2/);
    assert.ok(citationText.endsWith(origin + passage));
    await captureMockup(visitor, 'discovery-section-citation');
    await citation.getByRole('button', { name: 'Copy citation' }).click();
    await expect(citation.getByRole('status')).toHaveText('Citation copied.');
    assert.equal(await visitor.evaluate(() => navigator.clipboard.readText()), citationText);
    await citation.getByRole('button', { name: 'Done' }).click();
    await visitor.getByRole('link', { name: 'Release versions', exact: true }).click();
    await visitor.getByRole('link', { name: /Release 1 · Earlier/ }).click();
    await expect(visitor.getByText(/first review compared/)).toBeVisible();
    await captureMockup(visitor, 'discovery-earlier-release');
    await visitor.getByRole('button', { name: 'Full screen', exact: true }).click();
    await expect(visitor.getByRole('button', { name: 'Exit full screen', exact: true })).toBeVisible();
    await expect(visitor.getByLabel('Go to section')).toBeVisible();
    assert.ok(await visitor.evaluate(() => document.fullscreenElement));
    await visitor.getByRole('button', { name: 'Exit full screen', exact: true }).click();
    await expect(visitor.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible();
    const fallback = await visitorContext.newPage();
    await fallback.addInitScript(() => Object.defineProperty(document, 'fullscreenEnabled', { value: false }));
    await fallback.goto(release2);
    await fallback.getByRole('button', { name: 'Full screen', exact: true }).click();
    await expect(fallback.getByRole('dialog', { name: 'Full-screen reader' })).toBeVisible();
    await fallback.getByLabel('Go to section').selectOption('edition-' + latest + '-soil-and-water');
    await fallback.waitForURL(origin + passage);
    await captureMockup(fallback, 'discovery-full-screen');
    await fallback.keyboard.press('Escape');
    await expect(fallback.getByRole('dialog', { name: 'Full-screen reader' })).toHaveCount(0);

    await reader.goto('/work');
    await captureMockup(reader, 'discovery-workspace-home');
    await reader.getByRole('searchbox', { name: 'Search knowledge' }).fill('mulch moisture check');
    await reader.getByRole('button', { name: 'Search', exact: true }).click();
    assert.match(reader.url(), /scope=all/);
    await reader.getByLabel('Where to look').selectOption('workspace');
    await reader.getByLabel('Workspace editions').selectOption('earlier');
    await reader.getByRole('button', { name: 'Search', exact: true }).click();
    const privateResult = reader.getByRole('link', { name: 'Orchard season handbook', exact: true });
    const privateAddress = bookPath + '?edition=' + first + '#edition-' + first + '-soil-and-water';
    assert.equal(await privateResult.getAttribute('href'), privateAddress);
    await captureMockup(reader, 'discovery-workspace-results');
    await privateResult.click();
    await reader.waitForURL(origin + privateAddress);
    await expect(reader.getByRole('link', { name: 'Edition 1', exact: true })).toHaveAttribute('aria-current', 'page');
    await captureMockup(reader, 'discovery-workspace-exact');
    await reader.getByRole('button', { name: 'Save reference', exact: true }).click();
    await expect(reader.getByRole('status')).toHaveText('Reference saved.');
    await captureMockup(reader, 'discovery-reference-saved');
    await reader.goto(bookPath + '?edition=' + first + '#book-' + first);
    await reader.getByRole('button', { name: 'Save reference', exact: true }).click();
    await expect(reader.getByRole('status')).toHaveText('Reference saved.');
    await reader.goto('/read/orchard-field-guides#edition-' + latest + '-soil-and-water');
    await reader.getByRole('button', { name: 'Save reference', exact: true }).click();
    await expect(reader.getByRole('status')).toHaveText('Reference saved.');
    await reader.getByRole('link', { name: 'Saved references' }).click();
    await expect(reader.getByRole('heading', { name: 'Saved references', exact: true })).toBeVisible();
    const cards = reader.locator('.research-list > li');
    await expect(cards).toHaveCount(3);
    await expect(cards.nth(0).getByRole('link')).toHaveAttribute('href', origin + passage);
    await expect(cards.nth(1).getByRole('link')).toHaveAttribute('href', origin + bookPath + '?edition=' + first);
    await expect(cards.nth(2).getByRole('link')).toHaveAttribute('href', origin + privateAddress);
    await captureMockup(reader, 'discovery-saved-references');
    await admin.goto('/work/research');
    await expect(admin.getByText('No references on this page.')).toBeVisible();
    await reader.goto(privateAddress);
    await reader.getByRole('link', { name: 'Edition 2', exact: true }).click();
    await expect(reader.getByText(/Use the updated/)).toBeVisible();

    await mcp.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin)));
    const listed = (await mcp.listTools()).tools.map(tool => tool.name).sort();
    assert.deepEqual(listed, ['getReleasePassage', 'resolvePublicRelease', 'searchKnowledge']);
    async function invoke<T>(name: string, args: Record<string, unknown>) {
      const result = await mcp.callTool({ name, arguments: args });
      assert.ok(!result.isError, JSON.stringify(result));
      const validate = compileSchema(contracts.bundle(contracts.tools[name]!.outputSchema));
      assert.ok(validate(result.structuredContent), JSON.stringify(validate.errors));
      return (result.structuredContent as { result: T }).result;
    }
    const exactId = release2.split('/').at(-1)!;
    const search = await invoke<{ items: { url: string; slug?: string; release?: string; edition?: string; section?: string }[] }>(
      'searchKnowledge', { q: 'mulch moisture check' });
    const hit = search.items.find(item => item.edition === latest);
    assert.equal(hit?.url, origin + passage);
    const locator = { slug: hit?.slug, release: hit?.release, edition: hit?.edition, section: hit?.section };
    assert.deepEqual(locator, { slug: 'orchard-field-guides', release: exactId, edition: latest, section: 'soil-and-water' });
    const publicPrivate = await invoke<{ items: unknown[] }>('searchKnowledge', { q: 'cranberry watchlist' });
    assert.deepEqual(publicPrivate.items, []);
    const resolved = await invoke<{ release: { release: string }; versions: { current: boolean }[] }>(
      'resolvePublicRelease', { slug: 'orchard-field-guides' });
    assert.equal(resolved.release.release, exactId);
    assert.deepEqual(resolved.versions.map(version => version.current), [true, false]);
    const quoted = await invoke<{ text: string; citation: string }>('getReleasePassage', locator);
    assert.match(quoted.text, /updated mulch moisture check/);
    assert.equal(quoted.citation, citationText);
    if (process.env.TREESEED_MOCKUP_DIRECTORY) await writeTrace(process.env.TREESEED_MOCKUP_DIRECTORY, { search, resolved, locator, quoted });
    await withdrawFixtureRelease(admin, collection!, exactId);
    assert.equal((await visitor.request.get(release2)).status(), 404);
    assert.equal((await visitor.request.get(release1)).status(), 200);
    assert.equal((await mcp.callTool({ name: 'getReleasePassage', arguments: locator })).isError, true);
    assert.deepEqual((await invoke<{ items: unknown[] }>('searchKnowledge', { q: 'mulch moisture check' })).items, []);
    await visitor.goto('/');
    await expect(visitor.locator('.collection-card h2')).toHaveText(['Field station training']);
    await reader.goto('/work/research');
    await expect(reader.getByText('Reference unavailable')).toHaveCount(1);
    await reader.locator('.research-list > li').filter({ hasText: 'Reference unavailable' }).getByRole('button', { name: 'Remove saved reference' }).click();
    await expect(reader.locator('.research-list > li')).toHaveCount(2);
    await admin.goto('/work/branding');
    await admin.getByRole('checkbox', { name: 'Field station training' }).uncheck();
    await admin.getByRole('button', { name: 'Save homepage collections' }).click();
    await expect(admin.getByRole('status')).toHaveText('Homepage collections saved.');
    await visitor.goto('/');
    await expect(visitor.locator('.collection-card h2')).toHaveCount(0);
    await expect(visitor.getByRole('link', { name: 'Browse all collections' })).toBeVisible();
  } finally {
    await Promise.all([mcp.close(), browser.close()]);
  }
});

async function writeTrace(directory: string, results: object) {
  const { writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  await writeFile(join(directory, 'discovery-mcp.json'), JSON.stringify(results, null, 2));
}
