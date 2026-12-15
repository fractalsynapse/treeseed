import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const roots = ['packages', 'scripts', 'tests', 'config'];
const javascript = /\.(?:[cm]?js|jsx)$/;
const source = /\.(?:[cm]?[jt]sx?|astro|css)$/;
const platformOutput = fileURLToPath(new URL('../packages/platform/dist/', import.meta.url));
let violations = 0;
for (const file of readdirSync(new URL('../', import.meta.url), { withFileTypes: true })) {
  if (file.isFile() && javascript.test(file.name)) {
    violations++;
    console.error(`${file.name} must be authored in TypeScript.`);
  }
}
for (const root of roots) {
  const directory = new URL(`../${root}/`, import.meta.url);
  for (const file of readdirSync(directory, { recursive: true, withFileTypes: true })) {
    if (!file.isFile() || !source.test(file.name)) continue;
    const path = `${file.parentPath}/${file.name}`;
    if (path.startsWith(platformOutput)) continue;
    if (javascript.test(file.name)) {
      violations++;
      console.error(`${path} must be authored in TypeScript.`);
    }
    const content = readFileSync(path, 'utf8');
    const lines = content.trimEnd().split('\n').length;
    if (lines <= 500) continue;
    violations++;
    console.error(`${path} has ${lines} lines. The limit is 500.`);
  }
}
if (violations) process.exitCode = 1;
