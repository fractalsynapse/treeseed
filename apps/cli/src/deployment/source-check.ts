import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

export function checkSource(flags: readonly string[], root = process.cwd()) {
  const banPageStyles = flags.includes('--no-page-styles');
  const roots = flags.filter(flag => flag !== '--no-page-styles');
  const javascript = /\.(?:[cm]?js|jsx)$/;
  const source = /\.(?:[cm]?[jt]sx?|astro|css)$/;
  const generated = ['packages/sdk/dist', 'apps/platfolio/dist'].map(path => resolve(root, path) + sep);
  const report = (path: string, message: string) => {
    console.error(relative(root, path) + ' ' + message);
    process.exitCode = 1;
  };
  for (const file of readdirSync(root, { withFileTypes: true })) {
    if (file.isFile() && javascript.test(file.name)) report(join(root, file.name), 'must be authored in TypeScript.');
  }
  for (const name of roots.length ? roots : ['apps', 'packages', 'profiles', 'scripts', 'tests', 'config']) {
    const directory = resolve(root, name);
    if (!existsSync(directory)) continue;
    for (const file of readdirSync(directory, { recursive: true, withFileTypes: true })) {
      if (!file.isFile() || !source.test(file.name)) continue;
      const path = join(file.parentPath, file.name);
      if (generated.some(root => path.startsWith(root)) || relative(root, path).split(sep).includes('node_modules')) continue;
      if (javascript.test(file.name)) {
        report(path, 'must be authored in TypeScript.');
      }
      const content = readFileSync(path, 'utf8');
      if (banPageStyles && path.includes('/src/site/pages/') && file.name.endsWith('.astro') && /<style(?:\s|>)/i.test(content)) {
        report(path, 'embeds page CSS. Import the shared UI stylesheet instead.');
      }
      const lines = content.trimEnd().split('\n').length;
      if (lines > 500) report(path, 'has ' + lines + ' lines. The limit is 500.');
    }
  }
}
