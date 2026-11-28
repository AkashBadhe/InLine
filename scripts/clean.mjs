// Removes build output and node_modules. Node built-ins only, works on Windows.
import { rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const targets = [
  'node_modules',
  'apps/api/node_modules',
  'apps/api/dist',
  'apps/web/node_modules',
  'apps/web/dist',
  'apps/web/.angular',
  '.tmp',
];
for (const t of targets) {
  rmSync(join(root, t), { recursive: true, force: true });
  console.log('removed', t);
}
