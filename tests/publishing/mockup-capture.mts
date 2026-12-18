import assert from 'node:assert/strict';
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright';

const directory = process.env.TREESEED_MOCKUP_DIRECTORY;

export async function captureMockup(page: Page, state: string) {
  if (!directory) return;
  const original = page.viewportSize()!;
  await mkdir(directory, { recursive: true });
  try {
    for (const [label, viewport] of [
      ['desktop', { width: 1440, height: 868 }],
      ['mobile', { width: 390, height: 844 }],
    ] as const) {
      await page.setViewportSize(viewport);
      await page.evaluate(() => document.fonts.ready);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        `${state} exceeds the ${label} viewport`);
      const filename = `${state}-${label}.png`;
      await page.screenshot({ path: join(directory, filename), fullPage: true, animations: 'disabled' });
      await appendFile(join(directory, 'captures.jsonl'), JSON.stringify({
        state, filename, viewport, browser: page.context().browser()?.version(), path: new URL(page.url()).pathname,
      }) + '\n');
    }
  } finally {
    await page.setViewportSize(original);
  }
}
