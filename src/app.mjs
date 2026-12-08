import { aggregate, economics } from './metrics.mjs';
import { metrics, economicMetrics } from './catalog.mjs';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n, digits = 0) => n === null || n === undefined ? 'Нет данных' : new Intl.NumberFormat('ru-RU', { maximumFractionDigits: digits }).format(n);
const pct = n => n === null ? 'Нет данных' : `${num(n * 100, 1)}%`;
const rub = n => n === null ? 'Нет данных' : `${num(n)} ₽`;
const time = s => s === null ? 'Нет данных' : s >= 3600 ? `${num(s / 3600, 1)} ч` : `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
const date = value => value ? new Date(value).toLocaleString('ru-RU', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'medium' }) : 'Нет данных';
const roleNames = { analyst: 'Анализ', planner: 'План', designer: 'Сценарии', tester: 'Тесты', implementer: 'Реализация', reviewer: 'Ревью', diagnostician: 'Диагноз', presenter: 'Показ', repairer: 'Среда', release: 'Выпуск' };
const statusNames = { done: 'Завершено', failed: 'Сбой', interrupted: 'Прервано', pending: 'В работе', direction: 'Нужно решение', blocked: 'Заблокировано', acceptance: 'Ждёт приёмки', release: 'Ждёт выпуска', customer: 'Ждёт заказчика', working: 'В работе', plan: 'Ждёт согласования', clarification: 'Нужно уточнение', handoff: 'Передача', checkpoint: 'Контрольная точка', paused: 'Пауза', requirements: 'Требования', cancelled: 'Отменено' };
const badge = (text, tone = '') => `<span class="badge ${tone}">${esc(text)}</span>`;
const sourceLink = path => /^sources\/[\w/.-]+$/.test(path || '') ? `<a href="${esc(path)}" target="_blank" rel="noopener">Источник ↗</a>` : 'Нет ссылки';
const taskTitle = task => task.annotations?.displayTitle || task.title;
let bundle, current, activeTab = 'process', roleFilter = '', issueFilter = '';
let econInputs = null, econScenario = 'base';

function card(id, title, value, sub, target, tone = 'neutral') {
  return `<article class="metric ${tone}"><div class="label"><span>${esc(title)}</span><span class="id">${id}</span></div><div class="value">${esc(value)}</div><div class="sub">${esc(sub)}</div><div class="target">${esc(target)}</div></article>`;
}
function setTab(tab) {
  activeTab = tab;
  document.querySelectorAll('.panel').forEach(p => p.hidden = p.id !== tab);
  document.querySelectorAll('[data-tab]').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tab);
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  $('filters').hidden = !['process', 'incidents'].includes(tab);
  $('filter-note').hidden = $('filters').hidden;
  $('notice').hidden = $('filters').hidden;
  if (tab === 'economy') renderEconomy();
  if (tab === 'method') renderMethod();
  history.replaceState(null, '', '#' + tab);
}
function setDataset() {
  const records = bundle.datasets[$('dataset').value].records;
  const days = records.map(r => r.state.createdAt.slice(0, 10)).sort();
  $('from').value = days[0] || ''; $('to').value = days.at(-1) || '';
  $('task').innerHTML = '<option value="">Все задачи</option>' + records.map(r => `<option value="${esc(r.state.id)}">${esc(r.annotations?.displayTitle || r.state.title)}</option>`).join('');
  roleFilter = ''; issueFilter = ''; render();
}
function render() {
  const dataset = bundle.datasets[$('dataset').value];
  if ($('from').value && $('to').value && $('from').value > $('to').value) {
    $('error').textContent = 'Дата начала должна быть не позже даты окончания.'; $('error').hidden = false;
    $('process').innerHTML = ''; $('incidents').innerHTML = ''; $('notice').innerHTML = ''; return;
  }
  $('error').hidden = true;
  current = aggregate(dataset.records, { from: $('from').value, to: $('to').value, taskId: $('task').value });
  const a = current, simulated = dataset.kind === 'simulated';
  $('notice').innerHTML = `<div class="notice ${simulated ? 'warning' : ''}">${badge(simulated ? 'Сценарные данные' : 'Журнал системы', simulated ? 'warn' : 'blue')}<div><strong>${esc(dataset.note)}</strong><br>Выбрано задач: ${a.taskCount}. Реальных коммерческих приёмок: ${a.businessAccepted}. Пороги предварительные; SLA по ним не согласованы.</div></div>`;
  const latest = dataset.records.map(r => r.state.updatedAt).sort().at(-1);
  $('freshness').innerHTML = `<strong>${esc(dataset.label)}</strong>События: ${date(latest)} UTC<br>Сборка: ${date(bundle.builtAt)} UTC`;
  $('incident-count').textContent = a.issues.length;
  renderProcess(); renderIncidents();
}
function renderProcess() {
  const a = current;
  if (!a.taskCount) {
    $('process').innerHTML = '<div class="box empty"><h2>По выбранным фильтрам нет задач</h2><p>Измени даты или нажми «Сбросить». Без наблюдений нельзя рассчитать расходы и долю ошибок.</p></div>'; return;
  }
  const latest = a.tasks.map(t => t.updatedAt).sort().at(-1);
  const openJobs = a.tasks.flatMap(t => t.jobs).filter(j => j.status === 'pending').length;
  $('process').innerHTML = `
    <div class="section-heading"><h2>Результат и качество</h2><span>Срез на ${date(latest)} UTC · n = ${a.taskCount}</span></div>
    <div class="cards">
      ${card('M01', 'Завершение задач', pct(a.completionRate), `${a.done} из ${a.taskCount} задач · открыто ${a.taskCount - a.done}`, 'Ориентир: завершить все выбранные задачи', a.done === a.taskCount ? 'good' : 'alert')}
      ${card('M02', 'Календарный цикл', time(a.cycleSeconds), `мин:сек · медиана, n = ${a.cycleN}`, 'Ориентир: ≤30 мин · включает ожидание', a.cycleSeconds === null ? 'neutral' : a.cycleSeconds <= 1800 ? 'good' : 'alert')}
      ${card('M03', 'Ревью с первого раза', pct(a.firstPassRate), `${a.reviewedN} задач с известным первым ревью`, 'Ориентир: ≥80% · итоговое ревью отдельно', a.firstPassRate === null ? 'neutral' : a.firstPassRate >= .8 ? 'good' : 'alert')}
      ${card('M09', 'Полнота расходов', pct(a.costCoverage), `${a.knownCosts} из ${a.closedJobs} закрытых заданий`, 'Нужно 100% для финансовых выводов', a.costCoverage === 1 ? 'good' : 'alert')}
    </div>
    <div class="cards minor-cards">
      ${card('M04', 'Сбои выполнения ролей', pct(a.jobFailureRate), `${a.failedJobs} / ${a.closedJobs} · в работе ${openJobs}`, 'Ориентир: ≤10%; замечание ревью не сбой роли', a.jobFailureRate === null ? 'neutral' : a.jobFailureRate <= .1 ? 'good' : 'alert')}
      ${card('M05', 'Падения проверок', pct(a.checkFailureRate), `${a.failedChecks} / ${a.checks} · ожидаемый red: ${a.expectedRed}`, 'Ориентир: 0% после исправлений', a.checkFailureRate === null ? 'neutral' : a.checkFailureRate === 0 ? 'good' : 'alert')}
      ${card('M08', 'Неудачные выпуски', pct(a.releaseFailureRate), `${a.failedReleases} из ${a.releases} завершённых попыток`, 'Ориентир: 0%; без попыток доля не определена', a.releaseFailureRate === null ? 'neutral' : a.failedReleases ? 'alert' : 'good')}
      ${card('M06', 'Повторяющиеся причины', num(a.repeatedReasons), `Инциденты в журнале: ${a.issues.length}`, 'Ориентир: 0; повтор начинается со второго случая', a.repeatedReasons ? 'alert' : 'good')}
      ${card('M07', 'Ждут человека', num(a.attentionTasks.length), 'Решение, приёмка, передача или блокировка', 'Нужен ответственный и следующий шаг', a.attentionTasks.length ? 'alert' : 'good')}
      ${card('M10', 'Бизнес-пакеты в выборке', num(a.businessAccepted), 'ПСП · технические решения исключены', 'Фактический бизнес-эффект пока не измерен', 'neutral')}
    </div>
    <div class="grid2"><section class="box"><h2>Что требует внимания</h2><p class="caption">Следующие действия для выбранных задач</p>
      ${a.attentionTasks.length ? a.attentionTasks.map((t, i) => `<div class="focus-row"><span class="number">${i + 1}</span><div><p><strong>${esc(taskTitle(t))}</strong> ${badge(statusNames[t.status] || t.status, 'warn')}</p><small>${esc(t.owner)} · ${esc(t.annotations.nextAction || 'Проверить состояние задачи и записать решение о следующем шаге.')}</small></div></div>`).join('') : `<div class="focus-row"><span class="number">✓</span><div><p>В выбранных задачах нет ожидающих решений</p><small>Коммерческая приёмка учитывается отдельно от завершения задачи.</small></div></div>`}
      ${a.costCoverage !== 1 ? '<div class="focus-row"><span class="number">!</span><div><p>Подключить учёт труда и расходов</p><small>Нет биллинга и активного времени человека. Себестоимость реального результата неизвестна.</small></div></div>' : ''}
      ${a.firstPassRate !== null && a.firstPassRate < .8 ? `<div class="focus-row"><span class="number">↺</span><div><p>Разобрать возврат на первом ревью</p><small>Посмотреть причину и доказательство исправления в журнале.</small></div></div>` : ''}
      <button class="linkbutton" id="open-incidents">Открыть сбои и журнал →</button>
    </section><section class="box"><h2>Что известно о затратах</h2><p class="caption">Измеренные значения и недостающие данные</p><table><tbody>
      <tr><td>Расходы на роли</td><td class="right">${rub(a.totalCostRub)}</td></tr>
      <tr><td>Активный труд человека</td><td class="right">Нет данных</td></tr>
      <tr><td>Решения в журнале</td><td class="right">${a.decisions}<small>Синтетические решения исключены из бизнес-приёмки</small></td></tr>
      <tr><td>Ожидание передачи</td><td class="right">${time(a.handoffSeconds)}<small>мин:сек · transfer → take</small></td></tr>
      </tbody></table><p class="annotation">Экономическая модель использует допущения о человеко-часах. Длительность задачи включает ожидание и не заменяет эти измерения.</p><button class="linkbutton" id="open-economy">Открыть экономическую модель</button>
    </section></div>
    <div class="grid2"><section class="box"><h2>Интервалы работы ролей</h2><p class="caption">От подготовки задания до приёма ответа. Ожидания включены; параллельные интервалы не суммируются в цикл.</p>${timeline(a.tasks)}</section>
    <section class="box"><h2>Проверки по ходу работы</h2><p class="caption">Все запуски, включая ожидаемые падения до реализации</p>${checksTable(a.tasks)}</section></div>
    <section class="box" style="margin-top:20px"><h2>Выбранные задачи</h2><p class="caption">Состояние каждой задачи и ссылка на исходные данные</p><div class="table-wrap"><table><thead><tr><th>Задача</th><th>Состояние</th><th>Последнее ревью</th><th>Данные</th></tr></thead><tbody>${a.tasks.map(t => `<tr><td>${esc(taskTitle(t))}<small>${esc(t.id)}</small></td><td>${badge(statusNames[t.status] || t.status, t.status === 'done' ? 'ok' : 'warn')}</td><td>${esc(t.reviews.at(-1)?.data.verdict || 'Нет данных')}</td><td>${sourceLink(t.sourcePath)}</td></tr>`).join('')}</tbody></table></div></section>
    ${comparisonTable()}`;
  $('open-incidents').onclick = () => setTab('incidents');
  $('open-economy').onclick = () => setTab('economy');
}
function comparisonTable() {
  const rows = Object.entries(bundle.datasets).filter(([key]) => key !== 'drill').map(([, ds]) => {
    const a = aggregate(ds.records);
    return `<tr><td>${esc(ds.label)}<small>${ds.kind === 'simulated' ? 'Смоделированные данные' : 'Журнал системы'}</small></td><td class="right">${time(a.cycleSeconds)}</td><td class="right">${pct(a.firstPassRate)}</td><td class="right">${a.closedJobs}</td><td class="right">${rub(a.totalCostRub)}</td></tr>`;
  });
  return `<section class="box" style="margin-top:20px"><h2>Сравнение сценариев</h2><p class="caption">Все сценарии без фильтров дат. Модельные значения приведены для сравнения и не входят в фактическую статистику.</p><div class="table-wrap"><table><thead><tr><th>Сценарий и источник</th><th class="right">Цикл, мин:сек</th><th class="right">Первое ревью</th><th class="right">Задания</th><th class="right">Расходы</th></tr></thead><tbody>${rows.join('')}</tbody></table></div></section>`;
}
function timeline(tasks) {
  const rows = tasks.flatMap(t => t.jobs.map(j => ({ ...j, task: t.id, start: (Date.parse(j.startedAt) - Date.parse(t.createdAt)) / 1000 })));
  if (!rows.length) return '<p class="empty">Заданий нет.</p>';
  const end = Math.max(1, ...rows.map(j => j.start + (j.seconds || 0)));
  return `<div class="timeline">${rows.map(j => `<div class="timeline-row"><div>${esc(roleNames[j.role] || j.role)}${tasks.length > 1 ? `<small>${esc(j.task)}</small>` : ''}</div><div class="track" title="${esc(j.id)}: ${time(j.seconds)}"><span class="${esc(j.status)}" style="left:${j.start / end * 100}%;width:${Math.max(.5, (j.seconds || 0) / end * 100)}%"></span></div><span class="timeline-value">${time(j.seconds)}</span></div>`).join('')}</div><div class="axis"><span>0</span><span>${num(end / 120, 1)}</span><span>${num(end / 60, 1)} мин</span></div><p class="footer-note">Отсчёт от создания каждой задачи. Время подготовки/приёма не равно активному времени модели.</p>`;
}
function checksTable(tasks) {
  const rows = tasks.flatMap(t => t.checks.map((c, i) => ({ ...c, index: i + 1, red: t.expectedRed.some(x => x.at === c.at) })));
  return `<div class="table-wrap"><table><thead><tr><th>Запуск</th><th>Результат</th><th class="right">Длительность</th></tr></thead><tbody>${rows.map(c => `<tr><td>${c.index}. ${esc(c.kind)}<small>${date(c.at)}</small></td><td>${badge(c.red ? 'Ожидаемый red' : c.passed ? 'Пройдено' : 'Сбой', c.red ? 'blue' : c.passed ? 'ok' : 'bad')}</td><td class="right">${num(c.durationMs / 1000, 2)} с</td></tr>`).join('') || '<tr><td colspan="3">Запусков нет.</td></tr>'}</tbody></table></div>`;
}
function renderIncidents() {
  const a = current, issues = a.issues.filter(i => (!roleFilter || i.role === roleFilter) && (!issueFilter || i.status === issueFilter));
  const roles = [...new Set(a.issues.map(i => i.role))];
  $('incidents').innerHTML = `
    <div class="section-heading"><h2>Сбои, причины и действия</h2><span>Все выбранные задачи · инциденты: ${a.issues.length}</span></div>
    <div class="cards">${card('M04', 'Неуспешные задания', `${a.failedJobs} / ${a.closedJobs}`, pct(a.jobFailureRate), 'Failed + interrupted; pending исключены', a.failedJobs ? 'alert' : 'neutral')}
    ${card('M06', 'Повторяющиеся причины', num(a.repeatedReasons), 'Ключи с двумя и более случаями', 'Одинаковый симптом требует разбора причины', a.repeatedReasons ? 'alert' : 'neutral')}
    ${card('M07', 'Задачи для решения', num(a.attentionTasks.length), 'По текущему состоянию', 'Ответственный виден в обзоре процесса', a.attentionTasks.length ? 'alert' : 'neutral')}
    ${card('M08', 'Сбои выпуска', `${a.failedReleases} / ${a.releases}`, pct(a.releaseFailureRate), 'Начатые незавершённые попытки не успешны', a.failedReleases ? 'alert' : 'neutral')}</div>
    <div class="grid2"><section class="box"><h2>Группы причин</h2><p class="caption">Один диагноз и замечание ревью считаются одним инцидентом качества</p><div class="table-wrap"><table><thead><tr><th>Ключ причины</th><th class="right">Случаи</th><th class="right">Открыто</th></tr></thead><tbody>
    ${a.reasonGroups.map(g => `<tr><td><span class="reason-key">${esc(g.key)}</span><small>${esc(g.tasks.join(', '))}</small></td><td class="right">${g.count} ${g.count >= 2 ? badge('Повтор', 'warn') : ''}</td><td class="right">${g.open}</td></tr>`).join('') || '<tr><td colspan="3">Причин в выбранных данных нет.</td></tr>'}</tbody></table></div></section>
    <section class="box"><h2>Как разобрать сбой</h2><ol class="steps"><li>Найти задачу, время и роль в журнале.</li><li>Проверить ключ причины и предыдущие попытки. Если ошибка повторилась, разобраться с причиной перед следующим запуском.</li><li>Выбрать действие: исправить код, тесты, среду или уточнить требования.</li><li>После исправления повторить проверки и ревью той же версии. Записать, чем подтверждено исправление.</li></ol><p class="annotation">${esc(a.tasks.map(t => t.annotations.incidentSummary).filter(Boolean).join(' ') || 'В сценарии блокировок два задания tester не находят Chromium. Задача ждёт решения о среде. Повторный запуск в той же среде не устранит причину.')}</p></section></div>
    <section class="box" style="margin-top:20px"><h2>Журнал инцидентов</h2><p class="caption">Фильтры роли и состояния меняют только журнал. Карточки относятся ко всем выбранным задачам.</p>
    <div class="log-filters"><label>Роль<select id="role-filter"><option value="">Все</option>${roles.map(r => `<option value="${esc(r)}" ${r === roleFilter ? 'selected' : ''}>${esc(roleNames[r] || r)}</option>`).join('')}</select></label>
    <label>Состояние<select id="issue-filter"><option value="">Все</option><option value="open" ${issueFilter === 'open' ? 'selected' : ''}>Открытые</option><option value="resolved" ${issueFilter === 'resolved' ? 'selected' : ''}>Закрытые</option></select></label><button class="button subtle" id="download-log">Скачать журнал JSON</button></div>
    ${issues.map(i => `<details class="detail"><summary>${badge(i.status === 'open' ? 'Открыт' : 'Закрыт', i.status === 'open' ? 'bad' : 'ok')} ${esc(i.taskId)} · ${date(i.at)} · ${esc(roleNames[i.role] || i.role)}</summary><p class="reason-key">${esc(i.key)}</p><p>${esc(i.reason)}</p><p>Тип: ${esc(i.kind)}. Маршрут: ${esc(i.route)}. ${sourceLink(i.source)}</p>${i.actions?.length ? `<ul>${i.actions.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${i.status === 'resolved' ? `<p>Закрытие: ${esc(a.tasks.find(t => t.id === i.taskId)?.annotations.resolutionEvidence || 'Отмечено в аннотации источника.')}</p>` : ''}</details>`).join('') || '<p class="empty">Инцидентов по этим фильтрам нет.</p>'}
    </section>
    <section class="box" style="margin-top:20px"><h2>Первичный журнал событий</h2><p class="caption">Время, задача, этап и событие. Источник доступен для проверки.</p>
    ${a.tasks.map(t => `<details class="detail"><summary>${esc(t.id)} · ${t.events.length} событий</summary><div class="table-wrap"><table><thead><tr><th>Время UTC</th><th>Событие</th><th>Этап</th><th>Деталь</th></tr></thead><tbody>${t.events.map(e => `<tr><td>${date(e.at)}</td><td>${esc(e.type)}</td><td>${esc(e.status)}</td><td>${esc(e.job || e.action || e.kind || e.error || '')}</td></tr>`).join('')}</tbody></table></div><p>${sourceLink(t.sourcePath)}</p></details>`).join('')}
    </section>`;
  $('role-filter').onchange = e => { roleFilter = e.target.value; renderIncidents(); };
  $('issue-filter').onchange = e => { issueFilter = e.target.value; renderIncidents(); };
  $('download-log').onclick = () => download('incidents.json', { dataset: $('dataset').value, from: $('from').value, to: $('to').value, role: roleFilter, status: issueFilter, incidents: issues });
}
function download(name, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
}
function renderEconomy() {
  const { model, scenarios } = bundle.economy;
  if (!econInputs) econInputs = { demand: model.demand_packages_per_month, hours: scenarios.base.human_hours_per_accepted_package, cost: scenarios.base.agent_cost_per_accepted_package_rub, price: model.accepted_package_price_rub };
  const names = { conservative: 'Консервативный', base: 'Базовый', optimistic: 'Оптимистичный' };
  $('economy').innerHTML = `
    <div class="notice warning">${badge('Прогноз', 'warn')}<div><strong>Экономический эффект при заданных условиях.</strong><br>Часы, спрос, цена и расходы заданы как допущения. Фактическая прибыль пока не измерена.</div></div>
    <div class="section-heading"><h2>Прогноз по выбранным параметрам</h2><span>Стабильный месяц и первые 12 месяцев · ₽</span></div>
    <section class="box"><h2>Параметры сценария</h2><p class="caption">Спрос и цена меняются одновременно в AS-IS и TO-BE. Зарплатный бюджет сохраняется.</p>
    <div class="scenario-buttons">${Object.entries(names).map(([k, v]) => `<button data-scenario="${k}" class="${econScenario === k ? 'selected' : ''}">${v}</button>`).join('')}<button id="no-demand">Без роста спроса</button><button id="reset-economy">Сбросить параметры</button></div>
    <div class="economy-controls">
      ${slider('demand', 'Спрос, ПСП/мес.', 0, 80, 1, econInputs.demand)}
      ${slider('hours', 'Труд TO-BE, чел.-ч/ПСП', 4, 40, 1, econInputs.hours)}
      ${slider('cost', 'Агенты, ₽/ПСП', 0, 20000, 500, econInputs.cost)}
      <div><label class="slider-label" for="econ-price">Цена в обеих моделях, ₽/ПСП</label><input id="econ-price" type="number" min="0" max="1000000" step="1000" value="${econInputs.price}"><p class="footer-note">Исходная цена: 100 000 ₽</p></div>
    </div></section>
    <div id="economic-results"></div>
    <details class="box detail"><summary>Все исходные параметры и границы расчёта</summary><p>Источник: <a href="docs/business-metrics.md" target="_blank">описание бизнес-метрик</a>. <a href="sources/hw1/economics_results.json" target="_blank">Исходные значения JSON</a>.</p><div class="table-wrap"><table><thead><tr><th>Параметр модели</th><th class="right">Значение</th></tr></thead><tbody>${Object.entries(model).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="right">${num(v)}</td></tr>`).join('')}</tbody></table></div><p>7 сотрудников; 160 оплачиваемых часов на человека; 280 общих часов в месяц. Сопровождение занимает 40 часов, освоение в первом месяце ещё 80. Их зарплата уже учтена. Внедрение: 600 000 ₽. Налоги, сроки оплаты и прочие расходы компании за границами модели.</p></details>`;
  for (const id of ['demand', 'hours', 'cost', 'price']) $(`econ-${id}`).oninput = e => {
    if (!e.target.checkValidity() || e.target.value === '') {
      $('economic-results').innerHTML = '<div class="notice danger">Введите корректные неотрицательные параметры.</div>'; return;
    }
    econInputs[id] = Number(e.target.value); econScenario = 'custom';
    document.querySelectorAll('[data-scenario]').forEach(b => b.classList.remove('selected'));
    if ($(`output-${id}`)) $(`output-${id}`).textContent = num(econInputs[id]);
    renderEconomicResults();
  };
  document.querySelectorAll('[data-scenario]').forEach(b => b.onclick = () => {
    econScenario = b.dataset.scenario; econInputs.hours = scenarios[econScenario].human_hours_per_accepted_package; econInputs.cost = scenarios[econScenario].agent_cost_per_accepted_package_rub; renderEconomy();
  });
  $('no-demand').onclick = () => { econInputs.demand = 30; econScenario = 'custom'; renderEconomy(); };
  $('reset-economy').onclick = () => { econInputs = null; econScenario = 'base'; renderEconomy(); };
  renderEconomicResults();
}
function slider(id, text, min, max, step, value) {
  return `<div><label class="slider-label" for="econ-${id}">${text}<output id="output-${id}">${num(value)}</output></label><input type="range" id="econ-${id}" min="${min}" max="${max}" step="${step}" value="${value}"><div class="range-ends"><span>${num(min)}</span><span>${num(max)}</span></div></div>`;
}
function renderEconomicResults() {
  const model = { ...bundle.economy.model, demand_packages_per_month: econInputs.demand, accepted_package_price_rub: econInputs.price };
  const scenario = { human_hours_per_accepted_package: econInputs.hours, agent_cost_per_accepted_package_rub: econInputs.cost };
  const e = economics(model, scenario), before = e.before, after = e.steady;
  const compareRows = [
    ['E01', 'Принятый объём, ПСП/мес.', before.accepted, after.accepted, num],
    ['E02', 'Себестоимость, ₽/ПСП', before.unitCost, after.unitCost, rub],
    ['E03', 'Операционный результат, ₽/мес.', before.profit, after.profit, rub],
    ['E04', 'Человеческий труд, чел.-ч/ПСП', before.hours, after.hours, n => num(n, 1)],
    ['E05', 'Переменные агентные расходы, ₽/ПСП', null, after.variable, rub]
  ];
  $('economic-results').innerHTML = `
    <div class="cards money-cards" style="margin-top:20px">
      ${card('E03', 'Дополнительный результат / мес.', `${e.delta > 0 ? '+' : ''}${rub(e.delta)}`, 'TO-BE минус AS-IS · прогноз', e.delta >= 0 ? 'Результат TO-BE не ниже AS-IS' : 'Результат TO-BE ниже AS-IS', e.delta >= 0 ? 'good' : 'alert')}
      ${card('E02', 'Себестоимость TO-BE', rub(after.unitCost), `AS-IS: ${rub(before.unitCost)}`, 'Полная операционная стоимость / принятый объём', 'neutral')}
      ${card('E06', 'Дополнительный эффект за год', rub(e.net), 'После внедрения и дополнительных расходов', 'Первый месяц учитывает 80 часов освоения', e.net >= 0 ? 'good' : 'alert')}
      ${card('E06', 'ROI дополнительных затрат', pct(e.roi), 'Прогноз на 12 месяцев', 'В знаменателе внедрение и рост операционных расходов', e.roi !== null && e.roi >= 0 ? 'good' : 'alert')}
    </div>
    <div class="notice ${e.attainable ? 'success' : 'warning'}" style="margin-top:18px"><div><strong>${e.breakEven === null ? 'Цена пакета не превышает переменные расходы на него.' : `Чтобы сравняться с AS-IS, нужно ${e.breakEven} ПСП в стабильный месяц.`}</strong><br>Мощность TO-BE: ${after.capacity} ПСП. Спрос: ${model.demand_packages_per_month} ПСП. ${e.attainable ? 'При этих параметрах спроса и мощности достаточно для достижения порога.' : 'При текущих параметрах порог недостижим.'} Возврат разовых расходов в этот порог не входит.</div></div>
    <div class="grid2"><section class="box"><h2>AS-IS и TO-BE</h2><p class="caption">Один стабильный месяц · все значения прогнозные</p><div class="table-wrap"><table class="ledger"><thead><tr><th>Показатель</th><th class="right">AS-IS</th><th class="right">TO-BE</th></tr></thead><tbody>${compareRows.map(([id, title, a, b, format]) => `<tr><td>${esc(title)}<small>${id}</small></td><td class="right">${id === 'E05' ? 'В подписках' : format(a)}</td><td class="right">${format(b)}</td></tr>`).join('')}
      <tr><td>Выручка, ₽/мес.</td><td class="right">${rub(before.revenue)}</td><td class="right">${rub(after.revenue)}</td></tr>
      <tr><td>Операционные расходы, ₽/мес.</td><td class="right">${rub(before.cost)}</td><td class="right">${rub(after.cost)}</td></tr></tbody></table></div>
      <p class="footer-note">Переменная стоимость TO-BE уже включает неудачные попытки. В AS-IS LLM входят в фиксированные подписки.</p></section>
    <section class="box"><h2>Как спрос меняет эффект</h2><p class="caption">Дополнительный операционный результат, млн ₽/мес. · прочие выбранные параметры постоянны</p>${sensitivity(model, scenario)}<p class="footer-note">Обе модели ограничены одинаковым спросом. Линия пересекает ноль, когда дополнительные продажи покрывают дополнительные расходы.</p></section></div>
    <section class="box" style="margin-top:20px"><h2>Из чего складывается годовой эффект</h2><div class="table-wrap"><table><thead><tr><th>Дополнительная выручка</th><th>Дополнительные операционные расходы</th><th>Разовые расходы</th><th>Итог</th></tr></thead><tbody><tr><td>${rub(e.deltaRevenue)}</td><td>${rub(e.deltaCosts)}</td><td>${rub(e.investment)}</td><td>${rub(e.net)}</td></tr></tbody></table></div><p class="annotation">Для фактического расчёта нужны коммерческие приёмки, учёт человеческого времени и биллинг. Календарная длительность задачи включает ожидание и не заменяет человеко-часы.</p></section>`;
}
function sensitivity(model, scenario) {
  const points = Array.from({ length: 81 }, (_, demand) => economics({ ...model, demand_packages_per_month: demand }, scenario).delta / 1e6);
  const lo = Math.min(0, ...points), hi = Math.max(.1, ...points), span = hi - lo || 1;
  const x = n => 55 + n / 80 * 430, y = n => 210 - (n - lo) / span * 165;
  const path = points.map((n, i) => `${i ? 'L' : 'M'}${x(i).toFixed(2)},${y(n).toFixed(2)}`).join(' ');
  const val = points[model.demand_packages_per_month];
  return `<svg viewBox="0 0 520 260" role="img" aria-label="Чувствительность к спросу: при ${model.demand_packages_per_month} ПСП дополнительный результат ${num(val, 3)} миллиона рублей" class="chart">
    ${[lo, (lo + hi) / 2, hi].map(n => `<line class="gridline" x1="55" x2="485" y1="${y(n)}" y2="${y(n)}"/><text x="45" y="${y(n) + 4}" text-anchor="end">${num(n, 2)}</text>`).join('')}
    <line class="zero" x1="55" x2="485" y1="${y(0)}" y2="${y(0)}"/>
    <path d="${path}" fill="none" stroke="#247560" stroke-width="3"/>
    <circle cx="${x(model.demand_packages_per_month)}" cy="${y(val)}" r="5" fill="#183c42" stroke="white" stroke-width="2"/>
    ${[0, 20, 40, 60, 80].map(n => `<text x="${x(n)}" y="235" text-anchor="middle">${n}</text>`).join('')}<text x="270" y="255" text-anchor="middle">Спрос, ПСП/месяц</text></svg>`;
}
function renderMethod() {
  const sourceNames = Object.fromEntries(Object.entries(bundle.datasets).map(([key, ds]) => [key, ds.label]));
  $('method').innerHTML = `
    <div class="notice"><div><strong>Метрики помогают оценить завершение задач, качество результата и затраты.</strong><br>Задачи отбираются по дате создания в UTC. В расчёт входят все их события до последнего снимка. Экономический прогноз рассчитан на стабильный месяц и первые 12 месяцев после запуска.</div></div>
    <div class="grid2"><section class="box"><h2>Источники и обновление</h2><p class="caption">Снимки хранятся вместе с расчётами</p><ol class="steps"><li>Экспортировать завершённую или текущую задачу из агентной системы.</li><li>Выполнить <code>npm run import -- /путь/к/экспорту</code>. Импорт проверяет схему и фиксирует SHA-256 исходных файлов.</li><li>Указать подтверждённые исключения и закрытие инцидентов в <code>sources/annotations.json</code>.</li><li>Запустить тесты и сборку. При push CI повторяет проверки и публикует снимок на Pages.</li><li>Кнопка «Обновить» загружает опубликованный снимок. Фонового подключения к живым агентам здесь нет.</li></ol>
    <div class="filelinks"><a href="https://github.com/doesitworkornot/opencode_bp_metrics/blob/main/docs/business-metrics.md" target="_blank">Бизнес-метрики</a><a href="sources/rubric.json" target="_blank">Критерии оценки</a><a href="data/calculated.json" target="_blank">Расчёты JSON</a></div></section>
    <section class="box"><h2>Пропуски и ограничения</h2><ul class="steps"><li>Синтетические решения не считаются коммерческой приёмкой.</li><li>Неизвестные расходы остаются null. Нулевой знаменатель даёт «Нет данных».</li><li>Задания pending не входят в долю сбоев. Прерванные входят.</li><li>Ожидаемые падения до реализации исключаются из доли по явной аннотации.</li><li>Повторные события учитываются один раз; новые снимки одной задачи не увеличивают выпуск. Ошибочная хронология блокирует сборку.</li><li>Наблюдение из журнала системы и смоделированные сценарии рассчитываются отдельно. Сопоставимых фактических данных за предыдущий период нет.</li><li>Пороги 30 минут, 80% первого ревью и 10% сбоев предварительные. Их нужно уточнить по результатам работы.</li></ul></section></div>
    <section class="box" style="margin-top:20px"><h2>Паспорта операционных метрик</h2><div class="methods">${metrics.map(m => `<article class="method-card" id="${m.id}"><h3>${m.id}. ${m.title}</h3><p class="formula">${esc(m.formula)}</p><p>${esc(m.meaning)}</p><p><strong>Единицы:</strong> ${esc(m.unit)}. <strong>Источник:</strong> <code>${esc(m.source)}</code>.</p><p><strong>Сравнение:</strong> ${esc(m.target)}.</p></article>`).join('')}</div></section>
    <section class="box" style="margin-top:20px"><h2>Паспорта экономических метрик</h2><p class="caption">Источник E-метрик: допущения экономической модели. Для фактического расчёта нужны реестр приёмки, активное время и биллинг.</p><div class="methods">${economicMetrics.map(m => `<article class="method-card" id="${m.id}"><h3>${m.id}. ${m.title} · ${m.unit}</h3><p class="formula">${esc(m.formula)}</p><p>${esc(m.why)}</p><p>Сравнение: AS-IS при том же спросе и цене; для E06 нулевой дополнительный эффект.</p></article>`).join('')}</div></section>
    <section class="box" style="margin-top:20px"><h2>Происхождение данных</h2><p>Сборка: ${date(bundle.builtAt)} UTC.</p>${Object.entries(bundle.datasets).map(([key, ds]) => `<p><strong>${sourceNames[key]}:</strong> ${esc(ds.note)} Задач: ${ds.records.length}. Последнее событие: ${date(ds.records.map(r => r.state.updatedAt).sort().at(-1))} UTC.</p>`).join('')}
    ${bundle.manifests.map(m => `<details class="detail"><summary>${esc(m.id)} · файлы и SHA-256</summary><pre>${esc(JSON.stringify(m, null, 2))}</pre></details>`).join('')}
    </section>`;
}
async function load(initial = false) {
  $('refresh').disabled = true;
  try {
    const response = await fetch('data/bundle.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    bundle = await response.json();
    if (bundle.version !== 1) throw new Error('Неизвестная версия данных');
    $('error').hidden = true;
    if (initial) setDataset(); else render();
    if (activeTab === 'method') renderMethod();
    if (activeTab === 'economy') renderEconomy();
  } catch (e) { $('error').textContent = `Не удалось загрузить данные: ${e.message}. Проверь соединение и нажми «Обновить».`; $('error').hidden = false; }
  finally { $('refresh').disabled = false; }
}
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { if (bundle) setTab(b.dataset.tab); });
for (const id of ['from', 'to', 'task']) $(id).onchange = render;
$('dataset').onchange = setDataset; $('reset').onclick = setDataset; $('refresh').onclick = () => load();
await load(true);
if (bundle) setTab(['process', 'incidents', 'economy', 'method'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'process');
