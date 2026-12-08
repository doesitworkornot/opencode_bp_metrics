import { readFileSync, readdirSync, mkdirSync, cpSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { validateSnapshot } from '../src/metrics.mjs';

const root = resolve(import.meta.dirname, '..');
const source = resolve(process.argv[2] || '../hw_2/evidence/harness');
const state = JSON.parse(readFileSync(join(source, 'state.json'), 'utf8'));
const errors = validateSnapshot({ state });
if (errors.length) throw new Error(errors.join('; '));
if (!/^task-[a-zA-Z0-9-]+$/.test(state.id)) throw new Error('Некорректный ID задачи');
const snapshotsRoot = join(root, 'sources/hw2');
mkdirSync(snapshotsRoot, { recursive: true });
const existing = readdirSync(snapshotsRoot).find(name => {
  const file = join(snapshotsRoot, name, 'state.json');
  if (!existsSync(file)) return false;
  const old = JSON.parse(readFileSync(file, 'utf8'));
  return old.id === state.id && old.updatedAt === state.updatedAt;
});
const snapshot = existing || `${state.id}--${state.updatedAt.replace(/\D/g, '')}`;
const target = join(root, 'sources/hw2', snapshot);
mkdirSync(join(target, 'artifacts'), { recursive: true });
const files = ['state.json', ...readdirSync(join(source, 'artifacts')).filter(f => /^\d+-[a-z]+\.json$/.test(f)).map(f => `artifacts/${f}`)];
let sourceRevision = null;
try { sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {}
const manifest = {
  id: state.id, importedAt: new Date().toISOString(), observedAt: state.updatedAt,
  sourceRepository: sourceRevision ? 'https://github.com/doesitworkornot/opencode_bp_automation' : null,
  sourceRevision, note: `Экспорт задачи ДЗ 2; purpose=${state.purpose}.`, files: []
};
for (const name of files) {
  const buffer = readFileSync(join(source, name)), destination = join(target, name);
  if (existsSync(destination) && !buffer.equals(readFileSync(destination))) throw new Error(`Снимок ${state.id} уже существует с другим содержимым. Сначала разберите изменение источника.`);
  cpSync(join(source, name), destination);
  manifest.files.push({ path: `sources/hw2/${snapshot}/${name}`, sha256: createHash('sha256').update(buffer).digest('hex') });
}
writeFileSync(join(target, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Импортирован ${state.id}: ${files.length} файлов. Дата последнего события: ${state.updatedAt}.`);
