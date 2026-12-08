// Сценарные данные для сравнения показателей; события не получены из сессий агентов.
export function scenarioRecords() {
  function make({ id, title, day, minutes, stages, checks, reviews, diagnosis }) {
    const at = minute => new Date(Date.parse(`${day}T10:00:00Z`) + minute * 60000).toISOString();
    const sourcePath = `sources/${id}.json`;
    const jobs = stages.map(([role, start, end, cost], i) => ({
      id: `${id}-job-${i + 1}`, role, status: 'done',
      startedAt: at(start), finishedAt: at(end), usage: { costRub: cost }
    }));
    const artifacts = reviews.map(([index, verdict]) => ({
      role: 'reviewer', jobId: jobs[index].id, at: jobs[index].finishedAt,
      source: sourcePath, data: { verdict }
    }));
    if (diagnosis) artifacts.push({
      role: 'diagnostician', jobId: jobs[diagnosis.index].id,
      at: jobs[diagnosis.index].finishedAt, source: sourcePath,
      data: {
        repeatKey: 'notification:duplicate-delivery', route: 'implementation',
        cause: 'Повторная обработка события отправляет второе напоминание о той же встрече.',
        actions: ['Добавить проверку идентификатора отправки.', 'Повторить проверки повторной доставки и независимое ревью.']
      }
    });
    const events = [
      { at: at(0), type: 'created', status: 'working' },
      ...jobs.map(job => ({ at: job.finishedAt, type: 'job_finished', job: job.id, role: job.role, status: 'working', result: 'done' })),
      { at: at(minutes - 1), type: 'released', status: 'customer' },
      { at: at(minutes), type: 'completed', status: 'done' }
    ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    return {
      provenance: { kind: 'simulated', description: 'События, длительности и расходы заданы для сценарного сравнения.' },
      sourcePath, artifacts,
      state: {
        id, title, purpose: 'technical', owner: 'Координатор', status: 'done',
        createdAt: at(0), updatedAt: at(minutes), jobs, events, decisions: [],
        checks: checks.map(([minute, passed]) => ({
          kind: 'test', at: at(minute), passed, durationMs: 3000, exitCode: passed ? 0 : 1
        }))
      },
      annotations: {
        expectedRedChecks: [at(checks[0][0])],
        resolvedDiagnoses: diagnosis ? [jobs[diagnosis.index].id] : [],
        resolutionEvidence: diagnosis ? 'Добавлена проверка идентификатора отправки. Повторные проверки и ревью завершились успешно в сценарии.' : '',
        nextAction: 'Сценарий завершён. Для оценки фактического эффекта нужны данные о приёмке, труде и расходах.',
        incidentSummary: diagnosis
          ? 'В сценарии ревью выявило повторную отправку напоминания. После добавления проверки идентификатора отправки проверки и повторное ревью завершились успешно.'
          : 'В сценарии результат прошёл первое ревью. Неожиданных падений проверок и сбоев выпуска нет.'
      }
    };
  }
  return {
    reschedule: [make({
      id: 'scenario-reschedule', title: 'Перенос встречи', day: '2026-12-04', minutes: 18,
      stages: [['planner', 0, 2, 12], ['tester', 2, 5, 28], ['implementer', 5, 11, 45], ['reviewer', 11, 15, 22], ['presenter', 15, 17, 8]],
      checks: [[5, false], [11, true], [15, true]], reviews: [[3, 'pass']]
    })],
    reminder: [make({
      id: 'scenario-reminder', title: 'Напоминание о встрече', day: '2026-12-05', minutes: 42,
      stages: [['planner', 0, 3, 15], ['tester', 3, 8, 35], ['implementer', 8, 18, 70], ['reviewer', 18, 22, 30], ['diagnostician', 22, 25, 18], ['implementer', 25, 34, 55], ['reviewer', 34, 39, 28], ['presenter', 39, 41, 9]],
      checks: [[8, false], [18, true], [34, true], [39, true]], reviews: [[3, 'changes'], [6, 'pass']],
      diagnosis: { index: 4 }
    })]
  };
}
