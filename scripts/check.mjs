import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
const root = resolve(import.meta.dirname, '..');
function walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules', 'dist', '.local'].includes(e.name)) continue;
    const f = join(dir, e.name);
    if (e.isDirectory()) walk(f);
    else if (f.endsWith('.mjs')) execFileSync(process.execPath, ['--check', f]);
    else if (f.endsWith('.json')) JSON.parse(readFileSync(f, 'utf8'));
  }
}
walk(root); console.log('Синтаксис JavaScript и JSON проверен.');
