// Отдельный смоделированный журнал для проверки мониторинга повторных сбоев.
export function drillRecords() {
  const time = t => `2026-12-03T${t}:00.000Z`;
  const job = (id, role, start, end, status, extra = {}) => ({
    id, role, status, startedAt: time(start), finishedAt: time(end), usage: null, ...extra
  });
  const base = (id, title, status) => ({
    id, title, purpose: 'technical', owner: 'Учебный руководитель', status,
    createdAt: time('10:00'), updatedAt: time('10:30'), decisions: [], checks: [],
    jobs: [], events: [], requirementsVersion: 1
  });
  const browser = base('drill-browser', 'Повтор: браузер не установлен', 'direction');
  browser.jobs = [
    job('drill-plan', 'planner', '10:00', '10:02', 'done'),
    job('drill-test-1', 'tester', '10:02', '10:04', 'failed', { errorKey: 'environment:chromium-missing', error: 'Chromium не установлен. Исполняемый файл браузера не найден.' }),
    job('drill-test-2', 'tester', '10:05', '10:07', 'failed', { errorKey: 'environment:chromium-missing', error: 'Повторный запуск без изменения среды: Chromium не найден.' }),
    job('drill-diagnosis', 'diagnostician', '10:07', '10:08', 'done')
  ];
  browser.events = [
    { at: time('10:00'), type: 'created', status: 'working' },
    { at: time('10:02'), type: 'job_finished', job: 'drill-plan', result: 'done', status: 'working' },
    { at: time('10:04'), type: 'job_finished', job: 'drill-test-1', result: 'failed', status: 'working' },
    { at: time('10:07'), type: 'job_finished', job: 'drill-test-2', result: 'failed', status: 'working' },
    { at: time('10:08'), type: 'job_finished', job: 'drill-diagnosis', result: 'done', status: 'direction' }
  ];
  const release = base('drill-release', 'Сбой выпуска и прерванное восстановление', 'blocked');
  release.jobs = [
    job('drill-implement', 'implementer', '10:00', '10:05', 'done'),
    job('drill-review', 'reviewer', '10:05', '10:07', 'done'),
    job('drill-repair', 'repairer', '10:10', '10:15', 'interrupted', { errorKey: 'session:interrupted', error: 'Сессия восстановления прервана. Нужна проверка состояния перед recover.' })
  ];
  release.checks = [{ kind: 'smoke', at: time('10:09'), passed: false, durationMs: 2000, exitCode: 1, timedOut: false }];
  release.events = [
    { at: time('10:00'), type: 'created', status: 'working' },
    { at: time('10:05'), type: 'job_finished', job: 'drill-implement', result: 'done', status: 'working' },
    { at: time('10:07'), type: 'job_finished', job: 'drill-review', result: 'done', status: 'release' },
    { at: time('10:09'), type: 'release_failed', status: 'blocked', errorKey: 'release:health-unavailable', error: 'HTTP /health вернул 503 после переключения.', restored: true },
    { at: time('10:15'), type: 'job_finished', job: 'drill-repair', result: 'interrupted', status: 'blocked' }
  ];
  return [
    { state: browser, sourcePath: 'sources/drill.json', artifacts: [], annotations: { nextAction: 'Прекратить одинаковые повторы. Проверить наличие Chromium, восстановить среду по решению ответственного и повторить сценарий.' } },
    { state: release, sourcePath: 'sources/drill.json', artifacts: [{ role: 'reviewer', jobId: 'drill-review', at: time('10:07'), data: { verdict: 'pass' }, source: 'sources/drill.json' }], annotations: { nextAction: 'Проверить, завершилась ли сессия repairer. Затем восстановить состояние и устранить отказ health-check перед новым выпуском.' } }
  ];
}
