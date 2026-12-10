const express = require('express')
const { prisma } = require('../db')
const { requireAuth } = require('../middleware/auth')
const { requireProject } = require('../middleware/project-access')
const { toDate, varianceInDays } = require('../services/planning')
const router = express.Router()
router.use(requireAuth)
const fail = (status, code, message) => Object.assign(new Error(message), { status, code })
const lookup = value => /^\d+$/.test(value) ? { id: Number(value) } : { sharedId: value }
function calendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw fail(422, 'INVALID_DATE', 'Enter a valid calendar date')
  let date
  try { date = toDate(value) } catch (_) { throw fail(422, 'INVALID_DATE', 'Enter a valid calendar date') }
  if (date.toISOString().slice(0, 10) !== value) throw fail(422, 'INVALID_DATE', 'Enter a valid calendar date')
  return date
}
router.get('/reports/tasks/:taskId', async (req, res, next) => {
  try {
    const task = await prisma.task.findUnique({ where: lookup(req.params.taskId) })
    if (!task) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Task not found' } })
    await requireProject(req.actor, task.projectId)
    let baseline
    if (req.query.baselineId) {
      const id = Number(req.query.baselineId)
      if (!Number.isInteger(id)) return res.status(422).json({ error: { code: 'INVALID_BASELINE', message: 'Invalid baseline' } })
      baseline = await prisma.baseline.findFirst({ where: { id, projectId: task.projectId }, include: { tasks: true } })
    } else baseline = await prisma.baseline.findFirst({ where: { projectId: task.projectId }, orderBy: { versionNo: 'desc' }, include: { tasks: true } })
    if (!baseline) return res.status(404).json({ error: { code: 'BASELINE_NOT_FOUND', message: 'Approved baseline not found' } })
    const planned = baseline.tasks.find(row => row.taskId === task.id)
    const allocations = await prisma.allocation.findMany({
      where: { taskId: task.id, status: 'APPROVED' },
      include: { worker: { select: { label: true, sharedId: true } } },
      orderBy: { id: 'asc' }
    })
    const updates = await prisma.siteUpdate.findMany({
      where: { taskId: task.id, status: 'APPROVED', isCurrent: true },
      include: {
        author: { select: { loginLabel: true } },
        approvedBy: { select: { loginLabel: true } },
        allocation: { select: { worker: { select: { label: true, sharedId: true } } } }
      },
      orderBy: [{ workDate: 'asc' }, { id: 'asc' }]
    })
    const finished = updates.filter(row => row.actualFinishDate).at(-1)
    const latestProgress = updates.filter(row => row.progressPercent !== null).at(-1)
    const progressPercent = finished ? (finished.progressPercent ?? 100) : (latestProgress?.progressPercent ?? null)
    // Keep an explicit zero distinct from no submitted hours; the latter remains null.
    const recorded = updates.filter(row => row.recordedHours !== null)
    res.json({ taskId: task.sharedId || String(task.id), baselineId: baseline.id, baselineVersion: baseline.versionNo,
      baselineFinish: planned?.finishDate ?? null, actualFinish: finished?.actualFinishDate ?? null,
      finishVarianceDays: planned && finished ? varianceInDays(finished.actualFinishDate, planned.finishDate) : null,
      progressPercent,
      plannedHours: allocations.reduce((n, a) => n + Number(a.allocatedHours), 0),
      recordedHours: recorded.length ? recorded.reduce((n, u) => n + Number(u.recordedHours), 0) : null,
      hoursStatus: recorded.length ? 'reported' : 'not_reported',
      sources: {
        baselineId: baseline.id,
        taskId: task.id,
        allocationIds: allocations.map(a => a.id),
        updateIds: updates.map(u => u.id),
        baselineTask: planned || null,
        allocations: allocations.map(({ worker, ...a }) => ({
          ...a,
          workerLabel: worker?.label || null,
          workerSharedId: worker?.sharedId || null
        })),
        updates: updates.map(({ id, workDate, recordedHours, progressPercent: pct, actualFinishDate, allocationId, author, approvedBy, allocation }) => ({
          id, workDate, recordedHours, progressPercent: pct, actualFinishDate, allocationId,
          authorLabel: author?.loginLabel || null,
          approvedByLabel: approvedBy?.loginLabel || null,
          workerLabel: allocation?.worker?.label || null,
          workerSharedId: allocation?.worker?.sharedId || null
        }))
      } })
  } catch (e) { next(e) }
})
router.get('/reports/projects/:projectId', async (req, res, next) => {
  try {
    const reference = req.params.projectId
    const project = await prisma.project.findUnique({
      where: /^\d+$/.test(reference) ? { id: Number(reference) } : { sharedId: reference }
    })
    if (!project) throw fail(404, 'PROJECT_NOT_FOUND', 'Project not found')
    await requireProject(req.actor, project.id)
    const reportDateText = req.query.asOf || new Date().toISOString().slice(0, 10)
    const reportDate = calendarDate(reportDateText)
    const fromText = req.query.from || reportDateText.slice(0, 7) + '-01'
    const toText = req.query.to || reportDateText
    const from = calendarDate(fromText)
    const to = calendarDate(toText)
    if (from > to) throw fail(422, 'INVALID_PERIOD', 'The period start must be on or before the period end.')
    if (to > reportDate) throw fail(422, 'INVALID_PERIOD', 'The period end cannot be after the report date.')
    let baseline
    // Use a requested baseline when supplied; otherwise report against the latest approved version.
    if (req.query.baselineId) {
      const id = Number(req.query.baselineId)
      if (!Number.isInteger(id) || id < 1) throw fail(422, 'INVALID_BASELINE', 'Invalid baseline')
      baseline = await prisma.baseline.findFirst({ where: { id, projectId: project.id }, include: { tasks: true } })
    } else {
      baseline = await prisma.baseline.findFirst({
        where: { projectId: project.id }, orderBy: { versionNo: 'desc' }, include: { tasks: true }
      })
    }
    if (!baseline) throw fail(404, 'BASELINE_NOT_FOUND', 'Approved baseline not found')
    // Load independent report sources together to reduce response time.
    const [tasks, allocations, updates] = await Promise.all([
      prisma.task.findMany({ where: { projectId: project.id }, orderBy: { taskCode: 'asc' } }),
      prisma.allocation.findMany({
        where: { task: { projectId: project.id }, status: 'APPROVED', workDate: { gte: from, lte: to } },
        include: { worker: { select: { label: true, sharedId: true } } },
        orderBy: [{ workDate: 'asc' }, { id: 'asc' }]
      }),
      prisma.siteUpdate.findMany({
        where: { task: { projectId: project.id }, status: 'APPROVED', isCurrent: true, workDate: { lte: reportDate } },
        include: {
          author: { select: { loginLabel: true } },
          approvedBy: { select: { loginLabel: true } },
          allocation: { select: { worker: { select: { label: true, sharedId: true } } } }
        },
        orderBy: [{ workDate: 'asc' }, { id: 'asc' }]
      })
    ])
    const plannedById = new Map(baseline.tasks.map(row => [row.taskId, row]))
    const rows = tasks.map(task => {
      const planned = plannedById.get(task.id) || null
      // Only approved current updates contribute to the official progress result.
      const taskUpdates = updates.filter(row => row.taskId === task.id)
      const periodUpdates = taskUpdates.filter(row => row.workDate >= from && row.workDate <= to && row.recordedHours !== null)
      const taskAllocations = allocations.filter(row => row.taskId === task.id)
      const finished = taskUpdates.filter(row => row.actualFinishDate).at(-1)
      const latestProgress = taskUpdates.filter(row => row.progressPercent !== null).at(-1)
      const progressPercent = finished ? (finished.progressPercent ?? 100) : (latestProgress?.progressPercent ?? null)
      const hasStatus = taskUpdates.some(row => row.progressPercent !== null)
      const status = finished ? 'finished' : hasStatus ? 'unfinished' : 'not_reported'
      // Null means no report exists for this period; zero is a measured value.
      return {
        taskId: task.sharedId || String(task.id), taskCode: task.taskCode,
        title: planned?.title || task.title, baselineStatus: planned ? 'included' : 'new',
        taskStatus: task.status, status, progressPercent,
        overdue: status === 'unfinished' && !!planned && planned.finishDate < reportDate,
        baselineFinish: planned?.finishDate || null,
        actualFinish: finished?.actualFinishDate || null,
        finishVarianceDays: planned && finished ? varianceInDays(finished.actualFinishDate, planned.finishDate) : null,
        plannedHours: taskAllocations.reduce((sum, row) => sum + Number(row.allocatedHours), 0),
        recordedHours: periodUpdates.length ? periodUpdates.reduce((sum, row) => sum + Number(row.recordedHours), 0) : null,
        hoursStatus: periodUpdates.length ? 'reported' : 'not_reported',
        sources: {
          baselineId: planned ? baseline.id : null,
          baselineTask: planned,
          allocations: taskAllocations.map(row => ({
            id: row.id,
            workerId: row.workerId,
            workerLabel: row.worker?.label || null,
            workerSharedId: row.worker?.sharedId || null,
            workDate: row.workDate,
            allocatedHours: row.allocatedHours
          })),
          updates: taskUpdates.map(row => ({
            id: row.id,
            allocationId: row.allocationId,
            workDate: row.workDate,
            recordedHours: row.recordedHours,
            actualFinishDate: row.actualFinishDate,
            progressPercent: row.progressPercent,
            authorLabel: row.author?.loginLabel || null,
            approvedByLabel: row.approvedBy?.loginLabel || null,
            workerLabel: row.allocation?.worker?.label || null,
            workerSharedId: row.allocation?.worker?.sharedId || null
          }))
        }
      }
    })
    const reported = rows.filter(row => row.recordedHours !== null)
    res.json({
      project: { id: project.id, sharedId: project.sharedId, name: project.name },
      reportDate: reportDateText, from: fromText, to: toText,
      baseline: { id: baseline.id, versionNo: baseline.versionNo, approvedAt: baseline.approvedAt },
      tasks: rows,
      totals: {
        taskCount: rows.length,
        finished: rows.filter(row => row.status === 'finished').length,
        unfinished: rows.filter(row => row.status === 'unfinished').length,
        overdue: rows.filter(row => row.overdue).length,
        plannedHours: rows.reduce((sum, row) => sum + row.plannedHours, 0),
        recordedHours: reported.length ? reported.reduce((sum, row) => sum + row.recordedHours, 0) : null,
        reportedTaskCount: reported.length
      }
    })
  } catch (error) { next(error) }
})
module.exports = router

