import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';

const registry = 'https://registry.npmjs.org/';
const name = '@fractalsynapse/treeseed';
const packagePath = name.replace('/', '%2f');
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

type RegistryVersion = { dist?: { integrity?: string; tarball?: string } };

async function checkRegistry() {
  // The version endpoint can update before the package metadata used by npm install.
  const path = mode === 'verify' ? packagePath : `${packagePath}/${encodeURIComponent(version)}`;
  const accept = mode === 'verify'
    ? 'application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*'
    : 'application/json';
  const response = await fetch(new URL(path, registry), {
    headers: { accept, 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`npm registry returned HTTP ${response.status}.`);
  const registryDocument = await response.json() as RegistryVersion & { versions?: Record<string, RegistryVersion> };
  const installed = mode === 'verify' ? registryDocument.versions?.[version] : registryDocument;
  if (!installed) return false;
  if (installed.dist?.integrity !== integrity) {
    throw new Error(`${name}@${version} already exists with different integrity.`);
  }
  if (mode === 'publish') return true;

  // npm can list a version before its archive is downloadable.
  const tarball = new URL(installed.dist.tarball ?? '', registry);
  if (tarball.href !== new URL(`${name}/-/treeseed-${version}.tgz`, registry).href) {
    throw new Error(`Unexpected download URL for ${name}@${version}.`);
  }
  const download = await fetch(tarball, { signal: AbortSignal.timeout(10_000) });
  if (download.status === 404) return false;
  if (!download.ok) throw new Error(`npm download returned HTTP ${download.status}.`);
  const downloadedIntegrity = 'sha512-' + createHash('sha512').update(Buffer.from(await download.arrayBuffer())).digest('base64');
  if (downloadedIntegrity !== integrity) {
    throw new Error(`The published archive for ${name}@${version} differs from the tested artifact.`);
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
