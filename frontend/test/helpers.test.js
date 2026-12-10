import test from 'node:test'
import assert from 'node:assert/strict'
import {
  baselineScheduleChanges,
  buildProjectCsv,
  call,
  day,
  friendlyError,
  formatHashState,
  formatRoleLabel,
  formatStatusLabel,
  formatVarianceLabel,
  parseHashState,
  planChangeSummary,
  readableDay,
  safeCsvCell,
  validateNewTask,
  validateWorkingPlan,
  validDay
} from '../src/api.js'

test('API errors hide HTML error pages while preserving structured validation messages', async () => {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = async () => ({ ok: false, status: 404, text: async () => '<!DOCTYPE html><pre>Cannot GET /api/ml/study-summary</pre>' })
    await assert.rejects(call('/ml/study-summary'), error => /Something went wrong on our side/.test(error.message) && !/backend|API|endpoint/i.test(error.message))
    globalThis.fetch = async () => ({ ok: false, status: 502, text: async () => '<html>Bad gateway</html>' })
    await assert.rejects(call('/ml/study-summary'), error => /Something went wrong on our side/.test(error.message) && !/502|server error/i.test(error.message))
    globalThis.fetch = async () => ({ ok: false, status: 422, text: async () => JSON.stringify({ error: { message: 'Enter a positive duration' } }) })
    await assert.rejects(call('/ml/study-summary'), /Enter a positive duration/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('day and validDay validate strict YYYY-MM-DD calendar dates', () => {
  assert.equal(day('2026-11-04T00:00:00.000Z'), '2026-11-04')
  assert.equal(readableDay('2026-11-04T00:00:00.000Z'), '4 Nov 2026')
  assert.equal(readableDay('2026-02-30'), '')
  assert.equal(day(null), '')
  assert.equal(validDay('2026-11-04'), true)
  assert.equal(validDay('2026-02-30'), false)
  assert.equal(validDay('2026-11-4'), false)
})

test('planning and assignment errors explain the affected work', async () => {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = async () => ({ ok: false, status: 422, text: async () => JSON.stringify({ error: {
      code: 'DEPENDENCY_DATE_CONFLICT', message: 'A successor starts before its predecessor permits',
      details: {
        predecessor: { id: 'T101', title: 'Site setup', finishDate: '2026-11-03' },
        successor: { id: 'T102', title: 'Drainage', startDate: '2026-11-03' },
        earliestStart: '2026-11-04'
      }
    } }) })
    await assert.rejects(call('/tasks/T102'), error => {
      assert.match(friendlyError(error), /T102.*4 Nov 2026/)
      return true
    })
    assert.match(friendlyError({ code: 'CIRCULAR_DEPENDENCY', details: { activities: [{ id: 'T101' }, { id: 'T102' }, { id: 'T101' }] } }), /T101 → T102 → T101/)
    assert.match(friendlyError({ code: 'ALLOCATION_HAS_UPDATES', details: { allocationId: 5, updateId: 9 } }), /site report is linked to this worker booking/)
    assert.doesNotMatch(friendlyError({ code: 'DUPLICATE_UPDATE', details: { updateId: 9, status: 'SUBMITTED' } }), /#\d/)
    assert.match(friendlyError({ code: 'INVALID_CREDENTIALS', message: 'Invalid sign-in details' }), /Email or password is incorrect/)
    assert.match(friendlyError({ code: 'ALLOCATION_UNCHANGED' }), /Change the worker, work date, or hours/)
    assert.match(friendlyError({ code: 'TASK_INACTIVE' }), /Reactivate it in Planning/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('formatRoleLabel and formatStatusLabel render consistent sentence-case labels', () => {
  assert.equal(formatRoleLabel('PROJECT_MANAGER'), 'Project manager')
  assert.equal(formatRoleLabel('SITE_OFFICER'), 'Site officer')
  assert.equal(formatRoleLabel('ADMIN'), 'Administrator')
  assert.equal(formatStatusLabel('APPROVED'), 'Approved')
  assert.equal(formatStatusLabel('SUBMITTED'), 'Awaiting approval')
  assert.equal(formatStatusLabel('SUPERSEDED'), 'Superseded')
  assert.equal(formatStatusLabel('REVISED'), 'Revised')
  assert.equal(formatStatusLabel('CANCELLED'), 'Cancelled')
  assert.equal(formatVarianceLabel(0), 'On time')
  assert.equal(formatVarianceLabel(3), '3 days late')
  assert.equal(formatVarianceLabel(1), '1 day late')
  assert.equal(formatVarianceLabel(-1), '1 day early')
  assert.equal(formatVarianceLabel(-2), '2 days early')
  assert.equal(formatVarianceLabel(null), 'Pending finish')
})

test('validateWorkingPlan and validateNewTask reject invalid dates, milestones, and cycles', () => {
  const mk = obj => new Map(Object.entries(obj))
  const wrap = obj => {
    const m = mk(obj)
    return {
      get: k => m.get(k) ?? '',
      has: k => Boolean(m.get(k))
    }
  }

  const badPlan = validateWorkingPlan(wrap({
    title: 'Drainage',
    startDate: '2026-11-06',
    finishDate: '2026-11-04',
    predecessors: 'T102, T101'
  }), 'T102')
  assert.match(badPlan.finishDate, /Finish date/)
  assert.match(badPlan.predecessors, /depend on itself/)

  const badNew = validateNewTask(wrap({
    taskCode: 'BAD',
    newTitle: '',
    newStartDate: '2026-11-04',
    newFinishDate: '2026-11-05',
    newMilestone: true,
    newPredecessors: 'T101, T101'
  }))
  assert.ok(badNew.taskCode)
  assert.ok(badNew.newTitle)
  assert.match(badNew.newFinishDate, /milestone/)
  assert.match(badNew.newPredecessors, /once/)
})

test('planChangeSummary reports required skills and field changes accurately', () => {
  const before = JSON.stringify({ title: 'A', startDate: '2026-11-01', finishDate: '2026-11-02', isMilestone: false, predecessorIds: [1], skillIds: [1] })
  const afterSkills = JSON.stringify({ title: 'A', startDate: '2026-11-01', finishDate: '2026-11-02', isMilestone: false, predecessorIds: [1], skillIds: [1, 2] })
  assert.equal(planChangeSummary(before, afterSkills), 'Changed required skills')
  assert.equal(planChangeSummary(before, before), 'Saved without field changes')
})

test('baselineScheduleChanges distinguishes unchanged and revised working schedules', () => {
  const working = [{ id: 2, sharedId: 'T102', taskCode: 'T102', title: 'Install drainage', status: 'WORKING', startDate: '2026-11-04', finishDate: '2026-11-06', isMilestone: false, predecessorIds: ['T101'] }]
  const baseline = {
    versionNo: 1,
    tasks: [{ taskId: 2, taskCode: 'T102', title: 'Install drainage', startDate: '2026-11-04T00:00:00.000Z', finishDate: '2026-11-06T00:00:00.000Z', isMilestone: false }],
    dependencies: [{ predecessorId: 1, successorId: 2 }]
  }
  const withPredecessor = [{ id: 1, sharedId: 'T101', taskCode: 'T101', title: 'Excavate', status: 'WORKING', startDate: '2026-11-01', finishDate: '2026-11-03', isMilestone: false, predecessorIds: [] }, ...working]
  baseline.tasks.unshift({ taskId: 1, taskCode: 'T101', title: 'Excavate', startDate: '2026-11-01T00:00:00.000Z', finishDate: '2026-11-03T00:00:00.000Z', isMilestone: false })
  assert.deepEqual(baselineScheduleChanges(withPredecessor, baseline), { hasChanges: false, items: [] })
  const revised = withPredecessor.map(task => task.id === 2 ? { ...task, finishDate: '2026-11-07' } : task)
  const comparison = baselineScheduleChanges(revised, baseline)
  assert.equal(comparison.hasChanges, true)
  assert.match(comparison.items.join(' '), /T102: finish date changed/)
})

test('safeCsvCell protects spreadsheet formulas and buildProjectCsv includes Progress %', () => {
  assert.equal(safeCsvCell('=CMD()'), `"'=CMD()"`)
  assert.equal(safeCsvCell('He said "hi"'), `"He said ""hi"""`)
  const csv = buildProjectCsv({
    project: { sharedId: 'P001' },
    baseline: { versionNo: 2 },
    reportDate: '2026-11-12',
    from: '2026-11-01',
    to: '2026-11-12',
    tasks: [{
      taskId: 'T102',
      title: 'Sub-base compaction',
      status: 'unfinished',
      progressPercent: 65,
      baselineFinish: '2026-11-06T00:00:00Z',
      actualFinish: null,
      finishVarianceDays: null,
      plannedHours: 6,
      recordedHours: 4,
      sources: { baselineId: 1, allocations: [{ id: 10 }], updates: [{ id: 20 }] }
    }]
  })
  assert.match(csv.split('\r\n')[0], /Progress %/)
  assert.match(csv.split('\r\n')[1], /"65"/)
})

test('hash routing round-trips project, section, panel, and taskId cleanly', () => {
  const mlHash = formatHashState({ projectId: 'P001', section: 'ml', taskId: 'T102' })
  assert.equal(mlHash, '#project=P001&tab=ml')
  assert.equal(parseHashState(mlHash).section, 'ml')
  const encoded = formatHashState({ projectId: 'P001', section: 'planning', planningPanel: 'baseline', taskId: 'T102' })
  assert.equal(encoded, '#project=P001&tab=planning&panel=baseline&task=T102')
  assert.deepEqual(parseHashState(encoded), {
    projectId: 'P001',
    section: 'planning',
    planningPanel: 'baseline',
    taskId: 'T102'
  })
  assert.deepEqual(parseHashState('#project=P002&tab=badtab'), {
    projectId: 'P002',
    section: '',
    planningPanel: 'activity',
    taskId: ''
  })
})
