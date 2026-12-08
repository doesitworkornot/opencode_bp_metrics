export const TERMINAL = new Set(['done', 'failed', 'interrupted']);
export const ATTENTION = new Set(['clarification', 'plan', 'direction', 'checkpoint', 'acceptance', 'release', 'customer', 'handoff', 'blocked']);
export const ratio = (a, b) => b > 0 ? a / b : null;
export const median = values => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const ms = value => Date.parse(value);
const duration = (a, b) => (ms(b) - ms(a)) / 1000;
const finite = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function validateSnapshot(record) {
  const s = record.state, errors = [];
  if (!s || typeof s !== 'object') return ['Нет объекта state'];
  for (const key of ['id', 'title', 'status']) if (typeof s[key] !== 'string' || !s[key]) errors.push(`Нет ${key}`);
  if (!['technical', 'user'].includes(s.purpose)) errors.push('Неизвестный purpose');
  if (!Number.isFinite(ms(s.createdAt)) || !Number.isFinite(ms(s.updatedAt)) || ms(s.updatedAt) < ms(s.createdAt)) errors.push('Неверные границы времени задачи');
  for (const key of ['jobs', 'checks', 'events', 'decisions']) if (!Array.isArray(s[key])) errors.push(`Нет массива ${key}`);
  if (errors.length) return errors;
  const ids = new Set();
  for (const job of s.jobs) {
    if (!job.id || ids.has(job.id)) errors.push(`Повторный или пустой ID задания: ${job.id}`);
    ids.add(job.id);
    if (![...TERMINAL, 'pending'].includes(job.status)) errors.push(`Неизвестный статус ${job.id}`);
    if (!Number.isFinite(ms(job.startedAt)) || ms(job.startedAt) < ms(s.createdAt)) errors.push(`Неверный старт ${job.id}`);
    if (TERMINAL.has(job.status) && (!Number.isFinite(ms(job.finishedAt)) || ms(job.finishedAt) < ms(job.startedAt) || ms(job.finishedAt) > ms(s.updatedAt))) errors.push(`Неверное завершение ${job.id}`);
    if (job.usage?.costRub != null && !finite(job.usage.costRub)) errors.push(`Неверная стоимость ${job.id}`);
  }
  for (const c of s.checks) {
    if (!Number.isFinite(ms(c.at)) || ms(c.at) < ms(s.createdAt) || ms(c.at) > ms(s.updatedAt) || !finite(c.durationMs) || typeof c.passed !== 'boolean') errors.push('Некорректная запись проверки');
  }
  let prev = ms(s.createdAt);
  for (const e of s.events) {
    if (!Number.isFinite(ms(e.at)) || ms(e.at) < prev || ms(e.at) > ms(s.updatedAt)) errors.push('Нарушена хронология событий');
    prev = ms(e.at);
  }
  const eventIds = s.events.filter(e => e.id).map(e => e.id);
  if (new Set(eventIds).size !== eventIds.length) errors.push('Повторный event ID');
  for (const d of s.decisions) if (!Number.isFinite(ms(d.at)) || ms(d.at) < ms(s.createdAt) || ms(d.at) > ms(s.updatedAt)) errors.push('Неверное время решения');
  const red = record.annotations?.expectedRedChecks || [];
  for (const at of red) if (!s.checks.some(c => c.at === at && c.kind === 'test' && !c.passed)) errors.push('Пометка red не соответствует проваленной test-проверке');
  if (s.status === 'done' && !s.events.some(e => e.status === 'done')) errors.push('Нет события завершения задачи');
  return [...new Set(errors)];
}

export function deriveTask(record) {
  const errors = validateSnapshot(record);
  if (errors.length) throw new Error(`${record.state?.id || '?'}: ${errors.join('; ')}`);
  const s = record.state, artifacts = record.artifacts || [];
  const expectedRed = new Set(record.annotations?.expectedRedChecks || []);
  const seen = new Set();
  const events = s.events.filter(e => {
    // У старого экспорта нет event_id: точные повторные записи учитываются один раз.
    const key = e.id || JSON.stringify(e);
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
  const jobs = [...s.jobs].sort((a, b) => ms(a.startedAt) - ms(b.startedAt)).map(j => ({
    ...j, seconds: j.finishedAt ? duration(j.startedAt, j.finishedAt) : null,
    costRub: finite(j.usage?.costRub) ? j.usage.costRub : null
  }));
  const reviews = artifacts.filter(a => a.role === 'reviewer').sort((a, b) => ms(a.at) - ms(b.at));
  const firstReviewJob = jobs.find(j => j.role === 'reviewer' && j.status === 'done');
  const firstReview = firstReviewJob ? reviews.find(r => r.jobId === firstReviewJob.id) : null;
  const issues = jobs.filter(j => ['failed', 'interrupted'].includes(j.status)).map(j => ({
    id: `${s.id}:${j.id}`, taskId: s.id, at: j.finishedAt, role: j.role, jobId: j.id,
    key: j.errorKey || 'unclassified', reason: j.error || 'Причина не записана',
    kind: 'execution', status: record.annotations?.resolvedJobs?.includes(j.id) ? 'resolved' : 'open',
    source: record.sourcePath, route: 'diagnosis'
  }));
  for (const a of artifacts.filter(a => a.role === 'diagnostician')) {
    issues.push({
      id: `${s.id}:${a.jobId}`, taskId: s.id, at: a.at, role: 'diagnostician',
      jobId: a.jobId, key: a.data.repeatKey || 'unclassified', reason: a.data.cause,
      kind: 'quality', status: record.annotations?.resolvedDiagnoses?.includes(a.jobId) ? 'resolved' : 'open',
      route: a.data.route, source: a.source, actions: a.data.actions || []
    });
  }
  for (const [i, e] of events.entries()) if (e.type === 'release_failed') issues.push({
    id: `${s.id}:release:${i}`, taskId: s.id, at: e.at, role: 'release', jobId: null,
    key: e.errorKey || 'unclassified', reason: e.error || s.incident?.error || 'Причина выпуска не записана',
    kind: 'release', status: s.status === 'done' ? 'resolved' : 'open', source: record.sourcePath, route: 'repair',
    actions: [e.restored === true ? 'Предыдущая версия восстановлена; требуется исправление перед повтором.' : 'Проверить состояние среды и результат восстановления.']
  });
  const doneAt = s.status === 'done' ? events.findLast(e => e.status === 'done')?.at : null;
  const handoffs = [];
  let transfer = null;
  for (const d of s.decisions) {
    if (d.action === 'transfer') transfer = d;
    if (d.action === 'take' && transfer) {
      handoffs.push({ from: transfer.actor, to: d.actor, seconds: duration(transfer.at, d.at) }); transfer = null;
    }
  }
  const finished = jobs.filter(j => TERMINAL.has(j.status));
  return {
    ...s, sourcePath: record.sourcePath, jobs, events, reviews, firstReview,
    firstReviewEligible: !!firstReviewJob,
    issues, handoffs, expectedRed: s.checks.filter(c => expectedRed.has(c.at)),
    operationalChecks: s.checks.filter(c => !expectedRed.has(c.at)),
    cycleSeconds: doneAt ? duration(s.createdAt, doneAt) : null,
    elapsedSeconds: duration(s.createdAt, s.updatedAt),
    attention: ATTENTION.has(s.status),
    closedJobs: finished.length, failedJobs: finished.filter(j => j.status !== 'done').length,
    knownCosts: finished.filter(j => j.costRub !== null).length,
    totalCostRub: finished.length && finished.every(j => j.costRub !== null) ? finished.reduce((n, j) => n + j.costRub, 0) : null,
    annotations: record.annotations || {}
  };
}

export function aggregate(records, { from = '', to = '', taskId = '' } = {}) {
  const rejected = [], byId = new Map();
  for (const r of records) {
    const errors = validateSnapshot(r);
    if (errors.length) { rejected.push({ id: r.state?.id || '?', errors }); continue; }
    // Последний снимок одной задачи заменяет предыдущий, а не увеличивает объём.
    const old = byId.get(r.state.id);
    if (!old || ms(r.state.updatedAt) > ms(old.state.updatedAt)) byId.set(r.state.id, r);
    else if (ms(r.state.updatedAt) === ms(old.state.updatedAt) && JSON.stringify(old) !== JSON.stringify(r)) {
      throw new Error(`Конфликт снимков одной версии: ${r.state.id}`);
    }
  }
  const tasks = [...byId.values()].filter(r => {
    const day = r.state.createdAt.slice(0, 10);
    return (!from || day >= from) && (!to || day <= to) && (!taskId || r.state.id === taskId);
  }).map(deriveTask);
  const closedJobs = tasks.reduce((n, t) => n + t.closedJobs, 0);
  const failedJobs = tasks.reduce((n, t) => n + t.failedJobs, 0);
  const knownCosts = tasks.reduce((n, t) => n + t.knownCosts, 0);
  const checks = tasks.flatMap(t => t.operationalChecks);
  const failedChecks = checks.filter(c => !c.passed).length;
  const releases = tasks.flatMap(t => t.events.filter(e => ['released', 'release_failed'].includes(e.type)));
  const failedReleases = releases.filter(e => e.type === 'release_failed').length;
  const reviewed = tasks.filter(t => t.firstReview);
  const issues = tasks.flatMap(t => t.issues).sort((a, b) => ms(b.at) - ms(a.at));
  const groups = new Map();
  for (const issue of issues) {
    // Неизвестные причины не объединяем в ложную повторяющуюся ошибку.
    const groupKey = issue.key === 'unclassified' ? issue.id : issue.key;
    const g = groups.get(groupKey) || { key: issue.key, count: 0, open: 0, tasks: new Set(), reason: issue.reason };
    g.count++; g.open += issue.status === 'open' ? 1 : 0; g.tasks.add(issue.taskId); groups.set(groupKey, g);
  }
  const reasonGroups = [...groups.values()].map(g => ({ ...g, tasks: [...g.tasks] })).sort((a, b) => b.count - a.count);
  const done = tasks.filter(t => t.status === 'done').length;
  const business = tasks.filter(t => t.purpose === 'user' && t.status === 'done' && t.decisions.some(d => d.action === 'customer' && d.classification === 'accept' && d.purpose === 'user'));
  return {
    tasks, rejected, issues, reasonGroups, done, taskCount: tasks.length,
    completionRate: ratio(done, tasks.length), businessAccepted: business.length,
    cycleSeconds: median(tasks.map(t => t.cycleSeconds).filter(v => v !== null)),
    cycleN: tasks.filter(t => t.cycleSeconds !== null).length,
    firstPassRate: ratio(reviewed.filter(t => t.firstReview.data.verdict === 'pass').length, reviewed.length),
    reviewedN: reviewed.length, missingFirstReviews: tasks.filter(t => t.firstReviewEligible && !t.firstReview).length,
    closedJobs, failedJobs, jobFailureRate: ratio(failedJobs, closedJobs),
    checks: checks.length, failedChecks, checkFailureRate: ratio(failedChecks, checks.length),
    expectedRed: tasks.reduce((n, t) => n + t.expectedRed.length, 0),
    releases: releases.length, failedReleases, releaseFailureRate: ratio(failedReleases, releases.length),
    repeatedReasons: reasonGroups.filter(g => g.count >= 2).length,
    attentionTasks: tasks.filter(t => t.attention),
    costCoverage: ratio(knownCosts, closedJobs), knownCosts,
    totalCostRub: closedJobs && knownCosts === closedJobs ? tasks.reduce((n, t) => n + (t.totalCostRub || 0), 0) : null,
    decisions: tasks.reduce((n, t) => n + t.decisions.length, 0),
    handoffSeconds: median(tasks.flatMap(t => t.handoffs.map(h => h.seconds)))
  };
}

export function monthly(model, scenario = null, firstMonth = false) {
  for (const [key, value] of Object.entries(model)) if (!finite(value)) throw new Error(`Неверный параметр: ${key}`);
  const hours = scenario?.human_hours_per_accepted_package ?? model.baseline_hours_per_accepted_package;
  const variable = scenario?.agent_cost_per_accepted_package_rub ?? 0;
  if (!finite(hours) || hours <= 0 || !finite(variable) || !Number.isInteger(model.demand_packages_per_month) || !Number.isInteger(model.months) || model.months < 1) throw new Error('Проверь часы, спрос, горизонт и расходы');
  const payroll = model.developers * model.employer_cost_per_person_rub;
  const available = Math.max(0, model.developers * model.paid_hours_per_person - model.shared_overhead_hours
    - (scenario ? model.future_maintenance_hours + (firstMonth ? model.first_month_onboarding_hours : 0) : 0));
  const capacity = Math.floor(available / hours), accepted = Math.min(capacity, model.demand_packages_per_month);
  const fixed = payroll + model.shared_infrastructure_rub + (scenario ? model.future_platform_fixed_rub : model.baseline_llm_subscriptions_rub);
  const cost = fixed + accepted * variable, revenue = accepted * model.accepted_package_price_rub;
  return { available, capacity, accepted, hours, variable, fixed, cost, revenue, profit: revenue - cost, unitCost: accepted ? cost / accepted : null };
}

export function economics(model, scenario) {
  const before = monthly(model), steady = monthly(model, scenario), first = monthly(model, scenario, true);
  const investment = model.integration_setup_rub + model.external_training_rub + model.context_and_validation_setup_rub;
  const deltaRevenue = first.revenue + (model.months - 1) * steady.revenue - model.months * before.revenue;
  const deltaCosts = first.cost + (model.months - 1) * steady.cost - model.months * before.cost;
  const net = deltaRevenue - deltaCosts - investment, outlays = investment + Math.max(0, deltaCosts);
  const contribution = model.accepted_package_price_rub - scenario.agent_cost_per_accepted_package_rub;
  const breakEven = contribution > 0 ? Math.max(0, Math.ceil((steady.fixed + before.profit) / contribution)) : null;
  return { before, steady, first, investment, delta: steady.profit - before.profit, deltaRevenue, deltaCosts, net,
    roi: outlays ? net / outlays : null, breakEven,
    attainable: breakEven !== null && breakEven <= steady.capacity && breakEven <= model.demand_packages_per_month };
}
