import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const roots = ['apps', 'packages', 'scripts', 'tests', 'config', 'docs'];
const javascript = /\.(?:[cm]?js|jsx)$/;
const source = /\.(?:[cm]?[jt]sx?|astro|css)$/;
const themeOutput = fileURLToPath(new URL('../config/keycloak/themes/teamseed/login/resources/js/', import.meta.url));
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
    if (path.startsWith(themeOutput) || path.startsWith(platformOutput)) continue;
    if (javascript.test(file.name)) {
      violations++;
      console.error(`${path} must be authored in TypeScript.`);
    }
    const content = readFileSync(path, 'utf8');
    if (root === 'apps' && file.name.endsWith('.astro') && /<style(?:\s|>)/i.test(content)) {
      violations++;
      console.error(`${path} embeds page CSS. Import the shared UI stylesheet instead.`);
    }
    const lines = content.trimEnd().split('\n').length;
    if (lines <= 500) continue;
    violations++;
    console.error(`${path} has ${lines} lines. The limit is 500.`);
  }
}
if (violations) process.exitCode = 1;
