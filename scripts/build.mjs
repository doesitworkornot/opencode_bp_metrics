import { readFileSync, readdirSync, writeFileSync, mkdirSync, cpSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { aggregate, economics, validateSnapshot } from '../src/metrics.mjs';
import { drillRecords } from './drill.mjs';
import { scenarioRecords } from './scenarios.mjs';

const root = resolve(import.meta.dirname, '..'), out = join(root, 'dist');
const json = path => JSON.parse(readFileSync(join(root, path), 'utf8'));
const annotations = json('sources/annotations.json');
const records = [], manifests = [];
for (const id of readdirSync(join(root, 'sources/hw2'))) {
  const prefix = `sources/hw2/${id}`, state = json(`${prefix}/state.json`), manifest = json(`${prefix}/manifest.json`);
  for (const file of manifest.files) {
    const hash = createHash('sha256').update(readFileSync(join(root, file.path))).digest('hex');
    if (hash !== file.sha256) throw new Error(`Изменён исходный файл ${file.path}`);
  }
  manifests.push(manifest);
  const artifacts = [];
  for (const name of readdirSync(join(root, prefix, 'artifacts'))) {
    const match = name.match(/^(\d+)-([a-z]+)\.json$/);
    if (!match) continue;
    const event = state.events[Number(match[1])];
    if (!event || event.type !== 'job_finished' || event.role !== match[2]) throw new Error(`Не удалось связать отчёт с журналом: ${name}`);
    artifacts.push({ role: match[2], jobId: event.job, at: event.at, data: json(`${prefix}/artifacts/${name}`), source: `${prefix}/artifacts/${name}` });
  }
  records.push({ state, artifacts, sourcePath: `${prefix}/state.json`, annotations: annotations[state.id] || {} });
}
const drill = drillRecords();
const comparisons = scenarioRecords();
for (const r of [...records, ...drill, ...Object.values(comparisons).flat()]) {
  const errors = validateSnapshot(r);
  if (errors.length) throw new Error(`${r.state.id}: ${errors.join('; ')}`);
}
const sourceModel = json('sources/hw1/economics_results.json');
const scenarios = Object.fromEntries(Object.entries(sourceModel.scenarios).map(([k, v]) => [k, v.assumptions]));
const bundle = {
  version: 1, builtAt: new Date().toISOString(), timezone: 'UTC', manifests,
  datasets: {
    observed: { label: '01 · Отмена встречи', kind: 'observed-technical', note: 'Данные из журнала агентной системы. Решения участников синтетические; коммерческой приёмки нет.', records },
    reschedule: { label: '02 · Перенос встречи', kind: 'simulated', note: 'Сценарные данные: результат принят на первом ревью. Время и расходы смоделированы.', records: comparisons.reschedule },
    reminder: { label: '03 · Напоминание о встрече', kind: 'simulated', note: 'Сценарные данные: результат доработан после ревью. Время и расходы смоделированы.', records: comparisons.reminder },
    drill: { label: 'Инциденты и блокировки', kind: 'simulated', note: 'События смоделированы для проверки мониторинга повторных ошибок и блокировок.', records: drill }
  },
  economy: { status: sourceModel.status, model: sourceModel.model_assumptions, scenarios }
};
const observed = aggregate(records), demo = aggregate(drill);
const forecast = Object.fromEntries(Object.entries(scenarios).map(([key, scenario]) => [key, economics(bundle.economy.model, scenario)]));
const plain = a => ({
  tasks: a.taskCount, done: a.done, completionRate: a.completionRate, cycleSeconds: a.cycleSeconds,
  firstPassRate: a.firstPassRate, jobFailureRate: a.jobFailureRate, failedJobs: a.failedJobs, closedJobs: a.closedJobs,
  checkFailureRate: a.checkFailureRate, checks: a.checks, expectedRed: a.expectedRed,
  repeatedReasons: a.repeatedReasons, attentionTasks: a.attentionTasks.length,
  releaseFailureRate: a.releaseFailureRate, costCoverage: a.costCoverage, totalCostRub: a.totalCostRub,
  businessAccepted: a.businessAccepted, handoffSeconds: a.handoffSeconds, decisions: a.decisions
});
const computed = {
  observed: plain(observed), drill: plain(demo),
  ...Object.fromEntries(Object.entries(comparisons).map(([key, rs]) => [key, plain(aggregate(rs))])),
  forecast
};
if (existsSync(out)) rmSync(out, { recursive: true });
mkdirSync(join(out, 'data'), { recursive: true });
for (const path of ['index.html', 'src', 'docs', 'sources']) cpSync(join(root, path), join(out, path), { recursive: true });
writeFileSync(join(out, '.nojekyll'), '');
writeFileSync(join(out, 'sources/drill.json'), JSON.stringify(drill, null, 2) + '\n');
for (const record of Object.values(comparisons).flat()) writeFileSync(join(out, record.sourcePath), JSON.stringify(record, null, 2) + '\n');
writeFileSync(join(out, 'data/bundle.json'), JSON.stringify(bundle, null, 2) + '\n');
writeFileSync(join(out, 'data/calculated.json'), JSON.stringify(computed, null, 2) + '\n');
const csv = [['dataset', 'metric', 'value'], ...Object.keys(bundle.datasets).flatMap(ds => Object.entries(computed[ds]).map(([k, v]) => [ds, k, v ?? 'NA']))];
writeFileSync(join(out, 'data/metrics.csv'), '\ufeff' + csv.map(row => row.join(',')).join('\n') + '\n');
mkdirSync(join(root, 'evidence'), { recursive: true });
writeFileSync(join(root, 'evidence/calculated.json'), JSON.stringify(computed, null, 2) + '\n');
console.log(JSON.stringify({ observed: computed.observed, drill: computed.drill, baseForecast: { delta: forecast.base.delta, net: forecast.base.net, roi: forecast.base.roi } }, null, 2));
console.log('Сборка готова: dist/. Исходные данные проверены по SHA-256.');
