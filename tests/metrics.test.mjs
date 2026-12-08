import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aggregate, economics, monthly, validateSnapshot } from '../src/metrics.mjs';
import { drillRecords } from '../scripts/drill.mjs';
const bundle = JSON.parse(readFileSync(new URL('../dist/data/bundle.json', import.meta.url), 'utf8'));
const records = bundle.datasets.observed.records;
const clone = x => structuredClone(x);
const close = (a, b, delta = 1e-8) => assert.ok(Math.abs(a - b) < delta, `${a} != ${b}`);

test('Прогон ДЗ 2: исходные события дают проверяемые числа без коммерческой приёмки', () => {
  const a = aggregate(records);
  assert.equal(a.taskCount, 1); assert.equal(a.done, 1);
  assert.equal(a.closedJobs, 10); assert.equal(a.failedJobs, 0);
  assert.equal(a.firstPassRate, 0); assert.equal(a.reviewedN, 1);
  close(a.cycleSeconds, 1525.256);
  assert.equal(a.checks, 5); assert.equal(a.failedChecks, 0); assert.equal(a.expectedRed, 1);
  assert.equal(a.releases, 1); assert.equal(a.failedReleases, 0);
  assert.equal(a.issues.length, 1); assert.equal(a.issues[0].status, 'resolved');
  assert.equal(a.businessAccepted, 0); assert.equal(a.totalCostRub, null); assert.equal(a.costCoverage, 0);
  assert.equal(a.decisions, 7); close(a.handoffSeconds, 86.35);
});
test('Учебный журнал: повторная причина, interrupted и сбой выпуска согласованы с карточками', () => {
  const a = aggregate(drillRecords());
  assert.equal(a.taskCount, 2); assert.equal(a.closedJobs, 7); assert.equal(a.failedJobs, 3);
  close(a.jobFailureRate, 3 / 7);
  assert.equal(a.repeatedReasons, 1); assert.equal(a.reasonGroups[0].count, 2);
  assert.equal(a.attentionTasks.length, 2); assert.equal(a.issues.length, 4);
  assert.equal(a.releaseFailureRate, 1); assert.equal(a.checkFailureRate, 1);
  assert.equal(a.cycleSeconds, null); assert.equal(a.businessAccepted, 0);
});
test('Пустой период не превращается в 0% сбоев или нулевые расходы', () => {
  const a = aggregate(records, { from: '2030-01-01' });
  assert.equal(a.taskCount, 0);
  for (const k of ['completionRate', 'cycleSeconds', 'firstPassRate', 'jobFailureRate', 'checkFailureRate', 'releaseFailureRate', 'costCoverage', 'totalCostRub']) assert.equal(a[k], null, k);
});
test('Pending не входит в знаменатель; известный нулевой расход отличим от пропуска', () => {
  const r = clone(records[0]);
  r.state.jobs.push({ id: 'pending', role: 'analyst', status: 'pending', startedAt: r.state.updatedAt });
  r.state.jobs[0].usage = { costRub: 0 };
  const a = aggregate([r]);
  assert.equal(a.closedJobs, 10); assert.equal(a.knownCosts, 1); assert.equal(a.costCoverage, .1); assert.equal(a.totalCostRub, null);
});
test('Пропуск первого ревью исключается, последнее pass не выдаётся за первый успех', () => {
  const r = clone(records[0]); r.artifacts = r.artifacts.filter(a => a.jobId !== 'job-8ac53ce5');
  const a = aggregate([r]);
  assert.equal(a.firstPassRate, null); assert.equal(a.missingFirstReviews, 1);
});
test('Точное дублирование событий и снимков не удваивает выпуск', () => {
  const r = clone(records[0]);
  const released = r.state.events.find(e => e.type === 'released');
  r.state.events.splice(r.state.events.indexOf(released), 0, clone(released));
  const a = aggregate([r, r]);
  assert.equal(a.taskCount, 1); assert.equal(a.releases, 1);
});
test('Конфликт одного снимка отклоняется; более свежий снимок заменяет старый', () => {
  const r = clone(records[0]); r.state.title = 'Другое название';
  assert.throws(() => aggregate([records[0], r]), /Конфликт/);
  r.state.updatedAt = '2026-12-03T08:49:54.898Z';
  assert.equal(aggregate([records[0], r]).taskCount, 1);
});
test('Ошибки хронологии, затрат и повторные job ID отправляют задачу в карантин', () => {
  for (const change of [
    r => { r.state.jobs[0].finishedAt = '2000-01-01T00:00:00Z'; },
    r => { r.state.jobs[0].usage = { costRub: -1 }; },
    r => { r.state.jobs.push(clone(r.state.jobs[0])); },
    r => { r.annotations.expectedRedChecks = ['2026-12-02T08:25:36.483Z']; }
  ]) {
    const r = clone(records[0]); change(r);
    assert.ok(validateSnapshot(r).length);
    assert.equal(aggregate([r]).taskCount, 0);
    assert.equal(aggregate([r]).rejected.length, 1);
  }
});
test('Неизвестные причины не становятся повторяющейся ошибкой', () => {
  const rs = drillRecords(); delete rs[0].state.jobs[1].errorKey; delete rs[0].state.jobs[2].errorKey;
  assert.equal(aggregate(rs).repeatedReasons, 0);
});
test('Настоящая приёмка требует user и подтверждённого ответа, одного done мало', () => {
  const r = clone(records[0]); r.state.purpose = 'user';
  assert.equal(aggregate([r]).businessAccepted, 0);
  r.state.decisions.findLast(d => d.action === 'customer').purpose = 'user';
  assert.equal(aggregate([r]).businessAccepted, 1);
  r.state.status = 'working'; assert.equal(aggregate([r]).businessAccepted, 0);
});
test('Экономика воспроизводит базовый и два альтернативных сценария ДЗ 1', () => {
  const source = JSON.parse(readFileSync(new URL('../sources/hw1/economics_results.json', import.meta.url), 'utf8'));
  for (const [key, s] of Object.entries(source.scenarios)) {
    const e = economics(source.model_assumptions, s.assumptions);
    assert.equal(e.steady.accepted, s.steady_month.accepted_packages);
    assert.equal(e.delta, s.monthly_operating_result_delta_rub);
    assert.equal(e.net, s.annual.net_effect_rub);
    close(e.roi * 100, s.annual.roi_percent, .0051);
  }
  const e = economics(bundle.economy.model, bundle.economy.scenarios.base);
  assert.equal(e.delta, 1355000); assert.equal(e.net, 15660000); assert.equal(e.breakEven, 32);
  close(e.steady.unitCost, 52222.22222222222);
});
test('Нет роста спроса: отрицательный эффект, нулевой объём и дорогие агенты', () => {
  const { model, scenarios } = bundle.economy;
  const limited = economics({ ...model, demand_packages_per_month: 30 }, scenarios.base);
  assert.equal(limited.delta, -100000); assert.equal(limited.net, -1800000); assert.equal(limited.attainable, false);
  const zero = economics({ ...model, demand_packages_per_month: 0 }, scenarios.base);
  assert.equal(zero.steady.unitCost, null); assert.equal(zero.steady.accepted, 0);
  const expensive = economics(model, { ...scenarios.base, agent_cost_per_accepted_package_rub: 100001 });
  assert.equal(expensive.breakEven, null); assert.equal(expensive.attainable, false);
  assert.throws(() => monthly(model, { human_hours_per_accepted_package: 0, agent_cost_per_accepted_package_rub: 0 }));
});
test('Часы сопровождения и освоения уменьшают мощность, но не удваивают зарплаты', () => {
  const { model, scenarios } = bundle.economy;
  const e = economics(model, scenarios.conservative);
  assert.equal(e.steady.available, 800); assert.equal(e.first.available, 720);
  assert.equal(e.first.accepted, 32); assert.equal(e.steady.accepted, 36);
  assert.equal(e.first.fixed, e.steady.fixed);
  const short = monthly({ ...model, shared_overhead_hours: 2000 }, scenarios.base);
  assert.equal(short.accepted, 0);
});
