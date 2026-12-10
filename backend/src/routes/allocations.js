const express = require('express')
const { prisma } = require('../db')
const { requireAuth } = require('../middleware/auth')
const { requireProject } = require('../middleware/project-access')
const { toDate } = require('../services/planning')
const router = express.Router()
router.use(requireAuth)
const fail = (status, code, message) => Object.assign(new Error(message), { status, code })
const roundHours = value => Math.round(Number(value) * 100) / 100
const hasAtMostTwoDecimals = value => Math.abs(value * 100 - Math.round(value * 100)) <= 0.000001

function input(body) {
  const { workerId, workDate, hours } = body
  if (typeof workerId !== 'string' || !workerId.trim() ||
      !/^\d{4}-\d{2}-\d{2}$/.test(workDate || '') || typeof hours !== 'number' ||
      !Number.isFinite(hours) || hours <= 0 || !hasAtMostTwoDecimals(hours)) {
    throw fail(422, 'INVALID_ALLOCATION', 'Choose a worker and a date, and enter hours above 0 (for example 7.5).')
  }
  let day
  try { day = toDate(workDate) } catch (_) { throw fail(422, 'INVALID_DATE', 'Enter a valid calendar date') }
  if (day.toISOString().slice(0, 10) !== workDate) throw fail(422, 'INVALID_DATE', 'Enter a valid calendar date')
  return { workerId: workerId.trim(), day, hours: roundHours(hours) }
}

router.get('/tasks/:taskId/workforce-options', async (req, res, next) => {
  try {
    const reference = req.params.taskId
    const task = await prisma.task.findUnique({
      where: /^\d+$/.test(reference) ? { id: Number(reference) } : { sharedId: reference },
      include: { skills: { include: { skill: true } } }
    })
    if (!task) throw fail(404, 'TASK_NOT_FOUND', 'Task not found')
    await requireProject(req.actor, task.projectId, ['PROJECT_MANAGER'])
    if (typeof req.query.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(req.query.date)) {
      throw fail(422, 'INVALID_DATE', 'Enter a valid calendar date')
    }
    let day
    try { day = toDate(req.query.date) } catch (_) { throw fail(422, 'INVALID_DATE', 'Enter a valid calendar date') }
    if (day.toISOString().slice(0, 10) !== req.query.date) throw fail(422, 'INVALID_DATE', 'Enter a valid calendar date')
    let excludeId = null
    if (req.query.excludeAllocationId !== undefined && req.query.excludeAllocationId !== '') {
      excludeId = Number(req.query.excludeAllocationId)
      if (!Number.isInteger(excludeId) || excludeId < 1) {
        throw fail(422, 'INVALID_ALLOCATION', 'This worker booking could not be found. Refresh the page.')
      }
    }
    const [baseline, workers] = await Promise.all([
      prisma.baseline.findFirst({ where: { projectId: task.projectId }, orderBy: { versionNo: 'desc' }, include: { tasks: true } }),
      prisma.worker.findMany({
        where: { sharedId: { not: null } }, include: {
          skills: true, availability: { where: { workDate: day } },
          allocations: { where: { workDate: day, status: 'APPROVED', ...(excludeId ? { id: { not: excludeId } } : {}) } }
        }, orderBy: { sharedId: 'asc' }
      })
    ])
    const planned = baseline?.tasks.find(row => row.taskId === task.id)
    const dateAllowed = !!planned && !planned.isMilestone && day >= planned.startDate && day <= planned.finishDate
    const taskActive = task.status === 'WORKING'
    res.json({ taskId: task.sharedId || String(task.id), date: req.query.date,
      baselineId: baseline?.id || null,
      workers: workers.map(worker => {
        const missingSkillNames = task.skills
          .filter(required => !worker.skills.some(skill => skill.skillId === required.skillId))
          .map(required => required.skill.name)
        const available = worker.availability[0]
        const dailyCapacityHours = roundHours(worker.dailyCapacityHours)
        const committedHours = roundHours(worker.allocations.reduce((sum, row) => sum + Number(row.allocatedHours), 0))
        const taskCommittedHours = roundHours(worker.allocations
          .filter(row => row.taskId === task.id)
          .reduce((sum, row) => sum + Number(row.allocatedHours), 0))
        const capacity = available ? roundHours(Math.min(Number(available.availableHours), dailyCapacityHours)) : null
        const remainingHours = capacity === null ? null : roundHours(Math.max(0, capacity - committedHours))
        const flags = [
          ...(!taskActive ? ['TASK_INACTIVE'] : []),
          ...(!dateAllowed ? ['OUTSIDE_APPROVED_DATES'] : []),
          ...(missingSkillNames.length ? ['SKILL_MISMATCH'] : []),
          ...(!available ? ['AVAILABILITY_UNKNOWN'] : []),
          ...(capacity !== null && Math.round(committedHours * 100) > Math.round(capacity * 100) ? ['OVER_CAPACITY'] : []),
          ...(remainingHours === 0 ? ['FULLY_ALLOCATED'] : [])
        ]
        return {
          workerId: worker.sharedId, label: worker.label, dailyCapacityHours,
          availableHours: available ? roundHours(available.availableHours) : null,
          capacityHours: capacity, committedHours, taskCommittedHours, remainingHours,
          missingSkills: missingSkillNames, flags, eligible: flags.length === 0
        }
      })
    })
  } catch (error) { next(error) }
})

router.patch('/projects/:projectId/workers/:workerId/availability/:workDate', async (req, res, next) => {
  try {
    const reference = req.params.projectId
    const project = await prisma.project.findUnique({
      where: /^\d+$/.test(reference) ? { id: Number(reference) } : { sharedId: reference }
    })
    if (!project) throw fail(404, 'PROJECT_NOT_FOUND', 'Project not found')
    await requireProject(req.actor, project.id, ['PROJECT_MANAGER'])
    const { workDate } = req.params
    if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) throw fail(422, 'INVALID_DATE', 'Enter a valid calendar date')
    let day
    try { day = toDate(workDate) } catch (_) { throw fail(422, 'INVALID_DATE', 'Enter a valid calendar date') }
    if (day.toISOString().slice(0, 10) !== workDate) throw fail(422, 'INVALID_DATE', 'Enter a valid calendar date')
    const availableHours = req.body.availableHours
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : ''
    if (typeof availableHours !== 'number' || !Number.isFinite(availableHours) || availableHours < 0 || availableHours > 24 ||
        !hasAtMostTwoDecimals(availableHours)) {
      throw fail(422, 'INVALID_AVAILABILITY', 'Enter available hours between 0 and 24 (for example 7.5).')
    }
    if (!reason) throw fail(422, 'REASON_REQUIRED', 'Give a reason for the availability change')
    const worker = await prisma.worker.findUnique({ where: { sharedId: req.params.workerId } })
    if (!worker) throw fail(404, 'WORKER_NOT_FOUND', 'Worker not found')
    const normalizedAvailable = roundHours(availableHours)
    const result = await prisma.$transaction(async tx => {
      // Serialize availability changes with bookings; report affected assignments without cancelling them.
      await lockWorkers(tx, [worker.id])
      const availability = await tx.workerAvailability.upsert({
        where: { workerId_workDate: { workerId: worker.id, workDate: day } },
        update: { availableHours: normalizedAvailable }, create: { workerId: worker.id, workDate: day, availableHours: normalizedAvailable }
      })
      const allocations = await tx.allocation.findMany({
        where: { workerId: worker.id, workDate: day, status: 'APPROVED' },
        include: { task: { include: { project: true } } }, orderBy: { id: 'asc' }
      })
      const allocatedHours = roundHours(allocations.reduce((total, allocation) => total + Number(allocation.allocatedHours), 0))
      const capacityHours = roundHours(Math.min(normalizedAvailable, Number(worker.dailyCapacityHours)))
      const affected = Math.round(allocatedHours * 100) > Math.round(capacityHours * 100)
      await tx.provenanceEvent.create({ data: {
        entityType: 'WorkerAvailability', entityId: availability.id, action: 'AVAILABILITY_CHANGED',
        actorId: Number(req.actor.sub), reason
      } })
      return {
        workerId: worker.sharedId, workDate, availableHours: roundHours(availability.availableHours), capacityHours, allocatedHours, affected,
        impactedAllocations: affected ? allocations.map(allocation => ({
          allocationId: allocation.id, taskId: allocation.task.sharedId, projectId: allocation.task.project.sharedId,
          allocatedHours: roundHours(allocation.allocatedHours)
        })) : []
      }
    })
    res.json(result)
  } catch (error) { next(error) }
})

router.post('/projects/:projectId/workers/:workerId/availability-range', async (req, res, next) => {
  try {
    const reference = req.params.projectId
    const project = await prisma.project.findUnique({
      where: /^\d+$/.test(reference) ? { id: Number(reference) } : { sharedId: reference }
    })
    if (!project) throw fail(404, 'PROJECT_NOT_FOUND', 'Project not found')
    await requireProject(req.actor, project.id, ['PROJECT_MANAGER'])
    const { fromDate, toDate: endDateText, availableHours, weekdaysOnly = false } = req.body
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : ''
    if (typeof fromDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fromDate) ||
        typeof endDateText !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(endDateText)) {
      throw fail(422, 'INVALID_DATE', 'Enter valid start and end calendar dates')
    }
    let startDay, endDay
    try {
      startDay = toDate(fromDate)
      endDay = toDate(endDateText)
    } catch (_) {
      throw fail(422, 'INVALID_DATE', 'Enter valid start and end calendar dates')
    }
    if (startDay.toISOString().slice(0, 10) !== fromDate || endDay.toISOString().slice(0, 10) !== endDateText || endDay < startDay) {
      throw fail(422, 'INVALID_DATE', 'The end date must be on or after the start date.')
    }
    const spanDays = Math.round((endDay.valueOf() - startDay.valueOf()) / 86400000) + 1
    if (spanDays > 62) throw fail(422, 'INVALID_DATE', 'Choose a range of up to 62 calendar days at a time')
    if (typeof availableHours !== 'number' || !Number.isFinite(availableHours) || availableHours < 0 || availableHours > 24 ||
        !hasAtMostTwoDecimals(availableHours)) {
      throw fail(422, 'INVALID_AVAILABILITY', 'Enter available hours between 0 and 24 (for example 7.5).')
    }
    if (!reason) throw fail(422, 'REASON_REQUIRED', 'Give a reason for the availability change')
    const worker = await prisma.worker.findUnique({ where: { sharedId: req.params.workerId } })
    if (!worker) throw fail(404, 'WORKER_NOT_FOUND', 'Worker not found')

    const days = []
    for (let ms = startDay.valueOf(); ms <= endDay.valueOf(); ms += 86400000) {
      const current = new Date(ms)
      const dow = current.getUTCDay()
      if (weekdaysOnly && (dow === 0 || dow === 6)) continue
      days.push(current)
    }
    if (!days.length) throw fail(422, 'INVALID_DATE', 'None of the chosen weekdays fall between those dates. Widen the dates or pick other days.')

    const normalizedAvailable = roundHours(availableHours)
    const capacityHours = roundHours(Math.min(normalizedAvailable, Number(worker.dailyCapacityHours)))
    const result = await prisma.$transaction(async tx => {
      await lockWorkers(tx, [worker.id])
      const impactedAllocations = []
      for (const day of days) {
        const availability = await tx.workerAvailability.upsert({
          where: { workerId_workDate: { workerId: worker.id, workDate: day } },
          update: { availableHours: normalizedAvailable },
          create: { workerId: worker.id, workDate: day, availableHours: normalizedAvailable }
        })
        await tx.provenanceEvent.create({ data: {
          entityType: 'WorkerAvailability', entityId: availability.id, action: 'AVAILABILITY_CHANGED',
          actorId: Number(req.actor.sub), reason
        } })
        const allocations = await tx.allocation.findMany({
          where: { workerId: worker.id, workDate: day, status: 'APPROVED' },
          include: { task: { include: { project: true } } }, orderBy: { id: 'asc' }
        })
        const allocatedHours = roundHours(allocations.reduce((sum, row) => sum + Number(row.allocatedHours), 0))
        if (Math.round(allocatedHours * 100) > Math.round(capacityHours * 100)) {
          for (const allocation of allocations) {
            impactedAllocations.push({
              allocationId: allocation.id,
              taskId: allocation.task.sharedId,
              projectId: allocation.task.project.sharedId,
              workDate: day.toISOString().slice(0, 10),
              allocatedHours: roundHours(allocation.allocatedHours)
            })
          }
        }
      }
      return {
        workerId: worker.sharedId,
        fromDate,
        toDate: endDateText,
        updatedCount: days.length,
        availableHours: normalizedAvailable,
        capacityHours,
        affected: impactedAllocations.length > 0,
        impactedAllocations
      }
    })
    res.json(result)
  } catch (error) { next(error) }
})

async function lockWorkers(tx, ids) {
  // Lock workers in a stable order so concurrent multi-worker edits cannot deadlock.
  for (const id of [...new Set(ids)].sort((a, b) => a - b)) {
    await tx.$queryRaw`SELECT id FROM "Worker" WHERE id = ${id} FOR NO KEY UPDATE`
  }
}

async function check(tx, { worker, task, day, hours, excludeId }) {
  if (task.status !== 'WORKING') throw fail(422, 'TASK_INACTIVE', 'Cannot allocate work to an inactive task')
  // Use the latest approved baseline as the permitted work-date window.
  const baseline = await tx.baseline.findFirst({
    where: { projectId: task.projectId }, orderBy: { versionNo: 'desc' }, include: { tasks: true }
  })
  const planned = baseline?.tasks.find(row => row.taskId === task.id)
  if (!planned || day < planned.startDate || day > planned.finishDate || planned.isMilestone) {
    throw fail(422, 'OUTSIDE_APPROVED_DATES', 'Work date must be within the approved non-milestone task')
  }
  const skills = await tx.workerSkill.findMany({ where: { workerId: worker.id } })
  if (task.skills.some(skill => !skills.some(row => row.skillId === skill.skillId))) {
    throw fail(422, 'SKILL_MISMATCH', 'Worker lacks a required skill')
  }
  // Availability is date-specific and may be lower than the worker's normal capacity.
  const availability = await tx.workerAvailability.findUnique({
    where: { workerId_workDate: { workerId: worker.id, workDate: day } }
  })
  if (!availability) throw fail(422, 'AVAILABILITY_UNKNOWN', 'No availability was declared for this date')
  const sum = await tx.allocation.aggregate({
    where: { workerId: worker.id, workDate: day, status: 'APPROVED', ...(excludeId ? { id: { not: excludeId } } : {}) },
    _sum: { allocatedHours: true }
  })
  const capacity = Math.min(Number(availability.availableHours), Number(worker.dailyCapacityHours))
  // Include existing approved allocations to prevent double-booking across projects.
  if (Math.round((Number(sum._sum.allocatedHours || 0) + hours) * 100) > Math.round(capacity * 100)) {
    throw fail(422, 'OVER_CAPACITY', 'The worker does not have enough available hours')
  }
}

router.post('/allocations', async (req, res, next) => {
  try {
    const values = input(req.body)
    const taskRef = String(req.body.taskId ?? '')
    if (!taskRef) throw fail(422, 'INVALID_ALLOCATION', 'Choose an activity.')
    const task = await prisma.task.findUnique({
      where: /^\d+$/.test(taskRef) ? { id: Number(taskRef) } : { sharedId: taskRef },
      include: { skills: true }
    })
    if (!task) throw fail(404, 'TASK_NOT_FOUND', 'Task not found')
    await requireProject(req.actor, task.projectId, ['PROJECT_MANAGER'])
    const worker = await prisma.worker.findUnique({ where: { sharedId: values.workerId } })
    if (!worker) throw fail(404, 'WORKER_NOT_FOUND', 'Worker not found')
    const saved = await prisma.$transaction(async tx => {
      // Hold the worker row lock until validation and insertion commit, preventing capacity races.
      await lockWorkers(tx, [worker.id])
      await check(tx, { worker, task, ...values })
      return tx.allocation.create({ data: { workerId: worker.id, taskId: task.id, workDate: values.day, allocatedHours: values.hours } })
    })
    res.status(201).json(saved)
  } catch (error) { next(error) }
})

router.patch('/allocations/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id < 1) throw fail(422, 'INVALID_ALLOCATION', 'This worker booking could not be found. Refresh the page.')
    const original = await prisma.allocation.findUnique({ where: { id }, include: { task: { include: { skills: true } } } })
    if (!original) throw fail(404, 'ALLOCATION_NOT_FOUND', 'Allocation not found')
    await requireProject(req.actor, original.task.projectId, ['PROJECT_MANAGER'])
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : ''
    if (!reason) throw fail(422, 'REASON_REQUIRED', 'Give a reason for the allocation change')
    const values = input(req.body)
    const worker = await prisma.worker.findUnique({ where: { sharedId: values.workerId } })
    if (!worker) throw fail(404, 'WORKER_NOT_FOUND', 'Worker not found')
    const replacement = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Allocation" WHERE id = ${id} FOR UPDATE`
      const current = await tx.allocation.findUniqueOrThrow({ where: { id } })
      if (current.status !== 'APPROVED') throw fail(409, 'ALLOCATION_CHANGED', 'This allocation was already changed')
      if (current.workerId === worker.id && current.workDate.valueOf() === values.day.valueOf() &&
          Math.round(Number(current.allocatedHours) * 100) === Math.round(values.hours * 100)) {
        throw fail(422, 'ALLOCATION_UNCHANGED', 'Change the worker, work date, or hours before saving')
      }
      const activeUpdate = await tx.siteUpdate.findFirst({
        where: { allocationId: id, OR: [{ status: 'SUBMITTED' }, { status: 'APPROVED', isCurrent: true }] },
        select: { id: true }
      })
      if (activeUpdate) {
        throw Object.assign(fail(409, 'ALLOCATION_HAS_UPDATES', 'Reject or withdraw linked site updates before changing this allocation'), {
          details: { allocationId: id, updateId: activeUpdate.id }
        })
      }
      await lockWorkers(tx, [current.workerId, worker.id])
      await check(tx, { worker, task: original.task, ...values, excludeId: id })
      await tx.allocation.update({ where: { id }, data: { status: 'SUPERSEDED' } })
      const saved = await tx.allocation.create({ data: {
        workerId: worker.id, taskId: current.taskId, workDate: values.day,
        allocatedHours: values.hours, replacesId: id, reason
      } })
      await tx.provenanceEvent.create({ data: {
        entityType: 'Allocation', entityId: id, action: 'REVISED',
        fromState: 'APPROVED', toState: 'SUPERSEDED', actorId: Number(req.actor.sub), reason
      } })
      return saved
    })
    res.status(201).json(replacement)
  } catch (error) { next(error) }
})

router.post('/allocations/:id/cancel', async (req, res, next) => {
  try {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id < 1) throw fail(422, 'INVALID_ALLOCATION', 'This worker booking could not be found. Refresh the page.')
    const allocation = await prisma.allocation.findUnique({ where: { id }, include: { task: true } })
    if (!allocation) throw fail(404, 'ALLOCATION_NOT_FOUND', 'Allocation not found')
    await requireProject(req.actor, allocation.task.projectId, ['PROJECT_MANAGER'])
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : ''
    if (!reason) throw fail(422, 'REASON_REQUIRED', 'Give a reason for the cancellation')
    const cancelled = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Allocation" WHERE id = ${id} FOR UPDATE`
      const current = await tx.allocation.findUniqueOrThrow({ where: { id } })
      if (current.status !== 'APPROVED') throw fail(409, 'ALLOCATION_CHANGED', 'This allocation was already changed')
      const activeUpdate = await tx.siteUpdate.findFirst({
        where: { allocationId: id, OR: [{ status: 'SUBMITTED' }, { status: 'APPROVED', isCurrent: true }] },
        select: { id: true }
      })
      if (activeUpdate) {
        throw Object.assign(fail(409, 'ALLOCATION_HAS_UPDATES', 'Reject or withdraw linked site updates before cancelling this allocation'), {
          details: { allocationId: id, updateId: activeUpdate.id }
        })
      }
      await lockWorkers(tx, [current.workerId])
      const saved = await tx.allocation.update({ where: { id }, data: { status: 'CANCELLED', reason } })
      await tx.provenanceEvent.create({ data: {
        entityType: 'Allocation', entityId: id, action: 'CANCELLED',
        fromState: 'APPROVED', toState: 'CANCELLED', actorId: Number(req.actor.sub), reason
      } })
      return saved
    })
    res.json(cancelled)
  } catch (error) { next(error) }
})
module.exports = router
