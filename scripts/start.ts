import { resolveLockedProfile } from '../packages/platform/src/profile.ts';
import { serveProfile } from '../packages/platform/src/runtime.ts';
import { fileURLToPath } from 'node:url';

const filename = fileURLToPath(new URL('../treeseed-compat.json', import.meta.url));
await serveProfile(resolveLockedProfile(filename));
