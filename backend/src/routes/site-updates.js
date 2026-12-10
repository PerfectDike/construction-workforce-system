const express = require('express')
const { randomUUID } = require('crypto')
const { prisma } = require('../db')
const { requireAuth } = require('../middleware/auth')
const { requireProject } = require('../middleware/project-access')
const { toDate } = require('../services/planning')
const router = express.Router()
router.use(requireAuth)
const fail = (status, code, message) => Object.assign(new Error(message), { status, code })
const lookup = value => /^\d+$/.test(value) ? { id: Number(value) } : { sharedId: value }

router.post('/site-updates', async (req, res, next) => {
  try {
    const { allocationId, taskId, recordedHours, workDate, actualFinishDate, note, supersedesId, progressPercent } = req.body
    // Allocation-linked updates record hours; task-linked updates record progress only.
    const hasAllocation = Number.isInteger(allocationId) && allocationId > 0
    if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate || '')) throw fail(422, 'INVALID_DATE', 'Enter a valid work date')
    if (hasAllocation && (typeof recordedHours !== 'number' || !Number.isFinite(recordedHours) || recordedHours < 0 || Math.abs(recordedHours * 100 - Math.round(recordedHours * 100)) > 0.000001)) {
      throw fail(422, 'INVALID_UPDATE', 'Enter the hours worked (0 or more).')
    }
    if (!hasAllocation && (allocationId != null || recordedHours != null || !taskId)) {
      throw fail(422, 'INVALID_UPDATE', 'Choose a worker booking to record hours, or an activity to report progress.')
    }
    const day = toDate(workDate)
    if (day.toISOString().slice(0, 10) !== workDate) throw fail(422, 'INVALID_DATE', 'Enter a valid work date')
    const allocation = hasAllocation ? await prisma.allocation.findUnique({ where: { id: allocationId }, include: { task: true } }) : null
    if (hasAllocation && (!allocation || allocation.status !== 'APPROVED' || allocation.workDate.valueOf() !== day.valueOf())) {
      throw fail(422, 'INVALID_ALLOCATION', 'No worker is booked on this activity for that date. Pick another date, or ask your project manager to book the worker.')
    }
    const task = allocation?.task || await prisma.task.findUnique({ where: lookup(String(taskId)) })
    if (!task) throw fail(404, 'NOT_FOUND', 'Activity not found')
    // Site officers must belong to the project before they can submit evidence.
    await requireProject(req.actor, task.projectId, ['SITE_OFFICER'])
    if (!hasAllocation) {
      const baseline = await prisma.baseline.findFirst({ where: { projectId: task.projectId }, orderBy: { versionNo: 'desc' }, include: { tasks: { where: { taskId: task.id } } } })
      if (!baseline?.tasks.length) throw fail(422, 'BASELINE_REQUIRED', 'This activity is not on the approved schedule yet. A project manager needs to approve the schedule before anyone can report on it.')
    }
    let previous = null
    if (supersedesId != null) {
      // A correction may replace only the current approved entry for the same work item.
      previous = await prisma.siteUpdate.findUnique({ where: { id: Number(supersedesId) } })
      if (!previous || !previous.isCurrent || previous.status !== 'APPROVED' || previous.taskId !== task.id || previous.allocationId !== (allocation?.id ?? null) || previous.workDate.valueOf() !== day.valueOf()) {
        throw fail(422, 'INVALID_CORRECTION', 'Correction must reference a current approved entry for this activity and date')
      }
    }
    let finish = null
    if (actualFinishDate) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(actualFinishDate)) throw fail(422, 'INVALID_DATE', 'Enter a valid finish date')
      finish = toDate(actualFinishDate)
      if (finish.toISOString().slice(0, 10) !== actualFinishDate) throw fail(422, 'INVALID_DATE', 'Enter a valid finish date')
    }
    let pct = null
    if (progressPercent !== undefined && progressPercent !== null && progressPercent !== '') {
      if (!Number.isInteger(progressPercent) || progressPercent < 0 || progressPercent > 100) {
        throw fail(422, 'INVALID_UPDATE', 'Enter progress as a whole number from 0 to 100.')
      }
      pct = progressPercent
    } else if (finish) {
      pct = 100
    }
    if (!hasAllocation && pct === null) throw fail(422, 'INVALID_UPDATE', 'Enter a progress % or the date it finished.')
    // Lock the parent record so simultaneous submissions cannot create conflicting current entries.
    const row = await prisma.$transaction(async tx => {
      if (allocation) {
        await tx.$queryRaw`SELECT id FROM "Allocation" WHERE id = ${allocationId} FOR NO KEY UPDATE`
        const currentAllocation = await tx.allocation.findUniqueOrThrow({ where: { id: allocationId } })
        if (currentAllocation.status !== 'APPROVED') throw fail(409, 'INVALID_ALLOCATION', 'This worker booking was changed or cancelled by the project manager. Refresh the page to see the current bookings.')
      } else {
        await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${task.id} FOR NO KEY UPDATE`
      }
      if (previous) {
        const currentOriginal = await tx.siteUpdate.findUniqueOrThrow({ where: { id: previous.id } })
        if (currentOriginal.status !== 'APPROVED' || !currentOriginal.isCurrent) {
          throw fail(409, 'STALE_CORRECTION', 'The original entry is no longer current')
        }
        const pending = await tx.siteUpdate.findFirst({ where: { supersedesId: previous.id, status: 'SUBMITTED' } })
        if (pending) throw Object.assign(fail(409, 'DUPLICATE_UPDATE', 'A correction is already awaiting approval'), {
          details: { updateId: pending.id, status: pending.status }
        })
      } else {
        const duplicate = await tx.siteUpdate.findFirst({
          where: {
            ...(allocation ? { allocationId } : { taskId: task.id, allocationId: null, workDate: day }),
            OR: [{ status: 'SUBMITTED', supersedesId: null }, { status: 'APPROVED', isCurrent: true }]
          }
        })
        if (duplicate) throw Object.assign(fail(409, 'DUPLICATE_UPDATE', 'An entry for this activity and date is already pending or approved'), {
          details: { updateId: duplicate.id, status: duplicate.status }
        })
      }
      return tx.siteUpdate.create({ data: {
        entryKey: previous?.entryKey || randomUUID(), taskId: task.id,
        allocationId: allocation?.id ?? null, authorId: Number(req.actor.sub), workDate: day,
        recordedHours: allocation ? recordedHours : null, progressPercent: pct, actualFinishDate: finish, note, supersedesId: previous?.id, status: 'SUBMITTED'
      } })
    })
    res.status(201).json(row)
  } catch (e) { next(e) }
})
router.post('/site-updates/:id/approve', async (req, res, next) => {
  try {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id < 1) throw fail(422, 'INVALID_UPDATE', 'This report could not be found. Refresh the page.')
    const update = await prisma.siteUpdate.findUnique({ where: { id }, include: { task: true } })
    if (!update) throw fail(404, 'NOT_FOUND', 'Update not found')
    await requireProject(req.actor, update.task.projectId, ['PROJECT_MANAGER'])
    if (update.authorId === Number(req.actor.sub)) throw fail(403, 'SELF_APPROVAL', 'You cannot approve your own update')
    const approved = await prisma.$transaction(async tx => {
      // The row lock serializes decisions; a correction and its superseded entry change atomically.
      await tx.$queryRaw`SELECT id FROM "SiteUpdate" WHERE id = ${id} FOR UPDATE`
      const current = await tx.siteUpdate.findUnique({ where: { id } })
      if (current.status !== 'SUBMITTED') throw fail(409, 'INVALID_STATE', 'Someone already approved or rejected this report. Refresh the page to see the decision.')
      if (current.allocationId) {
        const allocation = await tx.allocation.findUnique({ where: { id: current.allocationId } })
        if (!allocation || allocation.status !== 'APPROVED') {
          throw fail(409, 'INVALID_ALLOCATION', 'This worker booking was changed or cancelled by the project manager. Refresh the page to see the current bookings.')
        }
      }
      if (current.supersedesId) {
        const changed = await tx.siteUpdate.updateMany({ where: { id: current.supersedesId, status: 'APPROVED', isCurrent: true }, data: { status: 'SUPERSEDED', isCurrent: false } })
        if (changed.count !== 1) throw fail(409, 'STALE_CORRECTION', 'The original entry is no longer current')
      }
      const row = await tx.siteUpdate.update({ where: { id }, data: { status: 'APPROVED', isCurrent: true, approvedById: Number(req.actor.sub) } })
      await tx.provenanceEvent.create({ data: { entityType: 'SiteUpdate', entityId: id, action: 'APPROVED', fromState: 'SUBMITTED', toState: 'APPROVED', actorId: Number(req.actor.sub) } })
      return row
    })
    res.json(approved)
  } catch (e) { next(e) }
})
router.post('/site-updates/:id/reject', async (req, res, next) => {
  try {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id < 1) throw fail(422, 'INVALID_UPDATE', 'This report could not be found. Refresh the page.')
    const update = await prisma.siteUpdate.findUnique({ where: { id }, include: { task: true } })
    if (!update) throw fail(404, 'NOT_FOUND', 'Update not found')
    await requireProject(req.actor, update.task.projectId, ['PROJECT_MANAGER'])
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : ''
    if (!reason) throw fail(422, 'REASON_REQUIRED', 'Give a reason for the rejection')
    const rejected = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "SiteUpdate" WHERE id = ${id} FOR UPDATE`
      const current = await tx.siteUpdate.findUniqueOrThrow({ where: { id } })
      if (current.status !== 'SUBMITTED') throw fail(409, 'INVALID_STATE', 'Someone already approved or rejected this report. Refresh the page to see the decision.')
      const saved = await tx.siteUpdate.update({ where: { id }, data: {
        status: 'REJECTED', decisionReason: reason, approvedById: Number(req.actor.sub)
      } })
      await tx.provenanceEvent.create({ data: {
        entityType: 'SiteUpdate', entityId: id, action: 'REJECTED',
        fromState: 'SUBMITTED', toState: 'REJECTED', actorId: Number(req.actor.sub), reason
      } })
      return saved
    })
    res.json(rejected)
  } catch (error) { next(error) }
})
router.post('/site-updates/:id/withdraw', async (req, res, next) => {
  try {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id < 1) throw fail(422, 'INVALID_UPDATE', 'This report could not be found. Refresh the page.')
    const update = await prisma.siteUpdate.findUnique({ where: { id }, include: { task: true } })
    if (!update) throw fail(404, 'NOT_FOUND', 'Update not found')
    await requireProject(req.actor, update.task.projectId, ['PROJECT_MANAGER'])
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : ''
    if (!reason) throw fail(422, 'REASON_REQUIRED', 'Give a reason for the withdrawal')
    const withdrawn = await prisma.$transaction(async tx => {
      // Withdrawal changes report eligibility and writes its audit reason in the same transaction.
      await tx.$queryRaw`SELECT id FROM "SiteUpdate" WHERE id = ${id} FOR UPDATE`
      const current = await tx.siteUpdate.findUniqueOrThrow({ where: { id } })
      if (current.status !== 'APPROVED' || !current.isCurrent) throw fail(409, 'INVALID_STATE', 'Only the latest approved report can be withdrawn. Refresh the page to see the current reports.')
      const saved = await tx.siteUpdate.update({ where: { id }, data: {
        status: 'WITHDRAWN', isCurrent: false, decisionReason: reason
      } })
      await tx.provenanceEvent.create({ data: {
        entityType: 'SiteUpdate', entityId: id, action: 'WITHDRAWN',
        fromState: 'APPROVED', toState: 'WITHDRAWN', actorId: Number(req.actor.sub), reason
      } })
      return saved
    })
    res.json(withdrawn)
  } catch (error) { next(error) }
})
router.get('/tasks/:taskId/site-updates', async (req, res, next) => {
  try {
    const task = await prisma.task.findUnique({ where: lookup(req.params.taskId) })
    if (!task) throw fail(404, 'NOT_FOUND', 'Task not found')
    await requireProject(req.actor, task.projectId)
    res.json(await prisma.siteUpdate.findMany({ where: { taskId: task.id, status: 'APPROVED', isCurrent: true }, orderBy: { id: 'asc' } }))
  } catch (e) { next(e) }
})
module.exports = router

