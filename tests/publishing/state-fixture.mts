import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import type { Page } from 'playwright';
import { captureMockup } from './mockup-capture.mts';

export const origin = process.env.TREESEED_ACCEPTANCE_ORIGIN;
export const reviewing = Boolean(process.env.TREESEED_MOCKUP_DIRECTORY);

function project() {
  const name = process.env.TREESEED_ACCEPTANCE_PROJECT;
  assert.match(name ?? '', /^treeseed-audit-\d+$/);
  assert.ok(origin && new URL(origin).hostname === '127.0.0.1');
  return name!;
}

export function fixtureSql(sql: string) {
  return execFileSync('docker', ['compose', '-f', 'compose.yaml', '-p', project(), 'exec', '-T', 'postgres',
    'psql', '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'treeseed'], { input: sql, encoding: 'utf8' }).trim();
}

export function realmFixture(...args: string[]) {
  return execFileSync('docker', ['compose', '-f', 'compose.yaml', '-p', project(), 'exec', '-T', 'identity', 'bash', '-ec', `
    cli=/opt/keycloak/bin/kcadm.sh
    "$cli" config credentials --server http://127.0.0.1:8080 --realm master --user local-admin --password "$KC_BOOTSTRAP_ADMIN_PASSWORD" >/dev/null 2>&1
    exec "$cli" "$@"
  `, 'realm-fixture', ...args], { encoding: 'utf8' });
}

export async function holdBackupWorker<T>(work: () => Promise<T>) {
  const worker = spawn('docker', ['compose', '-f', 'compose.yaml', '-p', project(), 'exec', '-T', 'postgres',
    'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'treeseed']);
  const exit = once(worker, 'exit');
  try {
    await new Promise<void>((resolve, reject) => {
      let output = '';
      worker.stdout.on('data', chunk => {
        output += chunk.toString();
        if (output.includes('fixture-lock-held')) resolve();
      });
      worker.on('error', reject);
      worker.on('exit', () => reject(new Error('The backup fixture could not pause its worker.')));
      worker.stdin.write("SELECT pg_advisory_lock(hashtext('historical-worker:standalone'));\n\\echo fixture-lock-held\n");
    });
    return await work();
  } finally {
    worker.stdin.end();
    await exit;
  }
}

export async function show(page: Page, path: string, expected: string | RegExp, state?: string, status = 200) {
  assert.equal((await page.goto(path))?.status(), status, path);
  await page.getByRole('heading', { name: expected, level: 1 }).waitFor();
  if (state) await captureMockup(page, state);
}

export async function submitAction(page: Page, path: string, fields: Record<string, string>, status = 303) {
  const reply = await page.request.post(path, { form: fields, headers: { Origin: origin! }, maxRedirects: 0 });
  assert.equal(reply.status(), status, path + ' ' + await reply.text());
  return reply;
}

export async function showFormResult(page: Page, path: string, fields: Record<string, string>, heading: string | RegExp,
  state: string, status: number) {
  const result = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === path);
  await page.evaluate(({ path, fields }) => {
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = path;
    for (const [name, value] of Object.entries(fields)) {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = name;
      input.value = value;
      form.append(input);
    }
    document.body.append(form);
    form.requestSubmit();
  }, { path, fields });
  assert.equal((await result).status(), status);
  await page.getByRole('heading', { name: heading, level: 1 }).waitFor();
  await captureMockup(page, state);
}

export async function withdrawFixtureRelease(page: Page, collection: string, release: string) {
  const setup = await submitAction(page, collection + '/withdraw', { release });
  const form = new URL(setup.headers().location!, origin);
  assert.equal(form.searchParams.get('action'), 'withdraw');
  const staged = await submitAction(page, form.pathname, { action: 'withdraw', reason: 'The field notes need a correction.' });
  await page.goto(staged.headers().location!);
  await page.getByRole('button', { name: 'Confirm withdrawal' }).click();
  await page.getByText('Release withdrawn.', { exact: true }).waitFor();
}
