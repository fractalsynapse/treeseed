import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';

const registry = 'https://registry.npmjs.org/';
const name = '@fractalsynapse/treeseed';
const [mode, directory] = process.argv.slice(2);
const version = process.env.GITHUB_REF_NAME ?? '';
if ((mode !== 'publish' && mode !== 'verify') || !directory || !version) {
  throw new Error('Use registry-package.ts publish or verify with an artifact directory and GITHUB_REF_NAME.');
}

const packed = JSON.parse(readFileSync(resolve(directory, 'pack.json'), 'utf8'));
if (!Array.isArray(packed) || packed.length !== 1) throw new Error('Expected exactly one reviewed npm archive.');
const [metadata] = packed;
const filename = `fractalsynapse-treeseed-${version}.tgz`;
if (metadata.name !== name || metadata.version !== version || metadata.filename !== filename) {
  throw new Error(`The reviewed archive must match ${name}@${version}.`);
}
const archive = resolve(directory, filename);
const integrity = 'sha512-' + createHash('sha512').update(readFileSync(archive)).digest('base64');
if (integrity !== metadata.integrity) throw new Error('The archive integrity differs from the pack report.');

async function checkRegistry() {
  const response = await fetch(new URL(`${encodeURIComponent(name)}/${encodeURIComponent(version)}`, registry), {
    headers: { 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`npm registry returned HTTP ${response.status}.`);
  const installed = await response.json() as { dist?: { integrity?: string } };
  if (installed.dist?.integrity !== integrity) {
    throw new Error(`${name}@${version} already exists with different integrity.`);
  }
  return true;
}

if (mode === 'publish') {
  if (await checkRegistry()) {
    console.log(`${name}@${version} already matches the tested archive.`);
  } else {
    const tag = version.includes('-') ? 'next' : 'latest';
    execFileSync('npm', ['publish', archive, '--access', 'public', '--tag', tag, '--ignore-scripts', '--registry', registry], {
      stdio: 'inherit',
    });
  }
} else {
  const availabilityDeadline = Date.now() + 20 * 60_000;
  let available = await checkRegistry();
  if (!available) console.log(`Waiting for npm to make ${name}@${version} available after publication.`);
  while (!available && Date.now() < availabilityDeadline) {
    await setTimeout(Math.min(15_000, availabilityDeadline - Date.now()));
    available = await checkRegistry();
  }
  if (!available) throw new Error(`${name}@${version} was not available from npm within 20 minutes of verification starting.`);
  execFileSync(process.execPath, ['--test', 'tests/publishing/packed-consumer.test.mts'], {
    stdio: 'inherit',
    env: { ...process.env, TREESEED_TEST_VERSION: version, TREESEED_TEST_INTEGRITY: integrity },
  });
}
