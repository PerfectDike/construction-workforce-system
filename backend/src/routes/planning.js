const express = require('express')
const { prisma } = require('../db')
const { requireAuth } = require('../middleware/auth')
const { requireProject } = require('../middleware/project-access')
const { assertAcyclic, validateTaskDates } = require('../services/planning')
const router = express.Router()
router.use(requireAuth)
router.get('/projects', async (req, res, next) => {
  try {
    const userId = Number(req.actor.sub)
    const user = await prisma.user.findUnique({ where: { id: userId }, include: { role: true } })
    if (!user || user.accountStatus !== 'ACTIVE') return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Account is unavailable' } })
    if (user.role.name === 'ADMIN') {
      const projects = await prisma.project.findMany({ orderBy: { id: 'asc' } })
      return res.json({ projects: projects.map(row => ({ id: row.id, sharedId: row.sharedId, name: row.name, status: row.status, role: 'ADMIN' })) })
    }
    const memberships = await prisma.projectMembership.findMany({ where: { userId, project: { status: 'ACTIVE' } }, include: { project: true }, orderBy: { projectId: 'asc' } })
    res.json({ projects: memberships.map(row => ({ id: row.project.id, sharedId: row.project.sharedId, name: row.project.name,
      status: row.project.status, role: row.roleName || user.role.name })) })
  } catch (error) { next(error) }
})
router.get('/projects/:projectId/baselines', async (req, res, next) => {
  try {
    const reference = req.params.projectId
    const project = await prisma.project.findUnique({ where: /^\d+$/.test(reference) ? { id: Number(reference) } : { sharedId: reference } })
    if (!project) return res.status(404).json({ error: { code: 'PROJECT_NOT_FOUND', message: 'Project not found' } })
    await requireProject(req.actor, project.id)
    const baselines = await prisma.baseline.findMany({
      where: { projectId: project.id },
      select: {
        id: true, versionNo: true, approvedAt: true, reason: true,
        tasks: { select: { taskId: true, taskCode: true, title: true, startDate: true, finishDate: true, isMilestone: true } },
        dependencies: { select: { predecessorId: true, successorId: true } }
      },
      orderBy: { versionNo: 'desc' }
    })
    res.json({ baselines })
  } catch (error) { next(error) }
})
router.get('/projects/:projectId/tasks', async (req, res, next) => {
  try {
    const reference = req.params.projectId
    const project = await prisma.project.findUnique({ where: /^\d+$/.test(reference) ? { id: Number(reference) } : { sharedId: reference } })
    if (!project) return res.status(404).json({ error: { code: 'PROJECT_NOT_FOUND', message: 'Project not found' } })
    await requireProject(req.actor, project.id)
    const [tasks, latestBaseline] = await Promise.all([
      prisma.task.findMany({
        where: { projectId: project.id },
        select: { id: true, sharedId: true, taskCode: true, title: true, status: true,
          startDate: true, finishDate: true, isMilestone: true,
          skills: { select: { skillId: true, skill: { select: { name: true } } } },
          allocations: { where: { status: 'APPROVED' }, select: { id: true, allocatedHours: true } },
          updates: { where: { status: 'SUBMITTED' }, select: { id: true } },
          predecessors: { select: { predecessor: { select: { id: true, sharedId: true, taskCode: true } } } }
        },
        orderBy: { taskCode: 'asc' }
      }),
      prisma.baseline.findFirst({
        where: { projectId: project.id },
        orderBy: { versionNo: 'desc' },
        select: { versionNo: true, tasks: { select: { taskId: true, startDate: true, finishDate: true, isMilestone: true } } }
      })
    ])
    const approvedById = new Map((latestBaseline?.tasks || []).map(row => [row.taskId, row]))
    res.json({
      latestBaselineVersion: latestBaseline?.versionNo ?? null,
      tasks: tasks.map(({ predecessors, skills, allocations, updates, ...task }) => {
        const snapshot = approvedById.get(task.id) || null
        return {
          ...task,
          skillIds: skills.map(row => row.skillId),
          skillNames: skills.map(row => row.skill.name),
          approvedAllocationCount: allocations.length,
          approvedAllocationHours: Math.round(allocations.reduce((sum, row) => sum + Number(row.allocatedHours), 0) * 100) / 100,
          approvedSchedule: snapshot ? { startDate: snapshot.startDate, finishDate: snapshot.finishDate, isMilestone: snapshot.isMilestone } : null,
          pendingUpdateCount: updates.length,
          predecessorIds: predecessors.map(({ predecessor }) => predecessor.sharedId || predecessor.taskCode || String(predecessor.id))
        }
      })
    })
  } catch (error) { next(error) }
})
const bad = (message, code = 'VALIDATION_ERROR', details) => Object.assign(new Error(message), { status: 422, code, details })
const readableDate = value => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const lookup = value => /^\d+$/.test(value) ? { id: Number(value) } : { sharedId: value }
async function validateSkills(tx, ids) {
  if (!Array.isArray(ids) || ids.some(id => !Number.isInteger(id) || id < 1) || new Set(ids).size !== ids.length) throw bad('Choose the required trades again. One of them is no longer valid.')
  if (await tx.skill.count({ where: { id: { in: ids } } }) !== ids.length) throw bad('One of the chosen trades no longer exists. Choose the required trades again.')
  return ids
}

async function validateDependencies(tx, projectId, taskId, predecessorIds, proposed) {
  if (!Array.isArray(predecessorIds) || new Set(predecessorIds.map(String)).size !== predecessorIds.length) throw bad('Each “Must follow” activity can only be added once.')
  const predecessors = []
  for (const id of predecessorIds) {
    const pred = await tx.task.findUnique({ where: lookup(String(id)) })
    if (!pred || pred.projectId !== projectId || pred.status !== 'WORKING') throw bad('One of the “Must follow” activities is not an active activity in this project. Remove it and try again.')
    predecessors.push(pred)
  }
  const all = await tx.taskDependency.findMany({ where: { successor: { projectId } } })
  const edges = all.filter(edge => edge.successorId !== taskId).concat(predecessors.map(pred => ({ predecessorId: pred.id, successorId: taskId })))
  try { assertAcyclic(edges) } catch (e) {
    if (e.code !== 'CIRCULAR_DEPENDENCY') throw bad(e.message, e.code, e.details)
    const cycleTasks = await tx.task.findMany({ where: { id: { in: e.details.taskIds } }, select: { id: true, sharedId: true, taskCode: true, title: true } })
    const byId = new Map(cycleTasks.map(row => [row.id, row]))
    throw bad(e.message, e.code, { activities: e.details.taskIds.map(id => {
      const row = byId.get(id)
      return { id: row?.sharedId || row?.taskCode || String(id), title: row?.title || '' }
    }) })
  }
  const tasks = await tx.task.findMany({ where: { projectId, status: 'WORKING' } })
  const byId = new Map(tasks.map(task => [task.id, task]))
  byId.set(taskId, { ...byId.get(taskId), ...proposed })
  for (const edge of edges) {
    const pred = byId.get(edge.predecessorId), succ = byId.get(edge.successorId)
    if (!pred || !succ) throw bad('One of the “Must follow” activities is not an active activity in this project. Remove it and try again.')
    const earliest = pred.finishDate.valueOf() + (pred.isMilestone ? 0 : 86400000)
    if (succ.startDate.valueOf() < earliest) throw bad('A successor starts before its predecessor permits', 'DEPENDENCY_DATE_CONFLICT', {
      predecessor: { id: pred.sharedId || pred.taskCode, title: pred.title, finishDate: pred.finishDate.toISOString().slice(0, 10) },
      successor: { id: succ.sharedId || succ.taskCode, title: succ.title, startDate: succ.startDate.toISOString().slice(0, 10) },
      earliestStart: new Date(earliest).toISOString().slice(0, 10)
    })
  }
  return predecessors
}

router.get('/tasks/:taskId/workflow', async (req, res, next) => {
  try {
    const task = await prisma.task.findUnique({
      where: lookup(req.params.taskId),
      select: {
        id: true, sharedId: true, taskCode: true, title: true, startDate: true, finishDate: true, status: true,
        isMilestone: true, projectId: true, skills: { select: { skillId: true, skill: { select: { name: true } } } },
        project: { select: { id: true, name: true, sharedId: true } },
        predecessors: { select: { predecessor: { select: { id: true, sharedId: true } } } }
      }
    })
    if (!task) return res.status(404).json({ error: { code: 'TASK_NOT_FOUND', message: 'Task not found' } })
    const role = await requireProject(req.actor, task.projectId)
    const manage = role === 'PROJECT_MANAGER'
    const baselines = await prisma.baseline.findMany({
      where: { projectId: task.projectId },
      select: { id: true, versionNo: true, approvedAt: true, reason: true,
        tasks: { where: { taskId: task.id }, select: { title: true, startDate: true, finishDate: true, isMilestone: true } },
        dependencies: { where: { successorId: task.id }, select: { predecessorId: true } }
      },
      orderBy: { versionNo: 'desc' }
    })
    const projectTaskRefs = await prisma.task.findMany({ where: { projectId: task.projectId }, select: { id: true, sharedId: true, taskCode: true } })
    const taskRefById = new Map(projectTaskRefs.map(row => [row.id, row.sharedId || row.taskCode || String(row.id)]))
    const submitHours = role === 'SITE_OFFICER'
    const [allocations, workers, updates, allocationHistory] = await Promise.all([
      prisma.allocation.findMany({
        where: { taskId: task.id, status: 'APPROVED' },
        select: { id: true, workerId: true, workDate: true, allocatedHours: true, worker: { select: { label: true, sharedId: true } } },
        orderBy: [{ workDate: 'asc' }, { id: 'asc' }]
      }),
      manage ? prisma.worker.findMany({
        where: { sharedId: { not: null } },
        select: {
          id: true, sharedId: true, label: true, dailyCapacityHours: true,
          skills: { select: { skillId: true, skill: { select: { name: true } } } },
          availability: { select: { workDate: true, availableHours: true }, orderBy: { workDate: 'asc' } }
        },
        orderBy: { sharedId: 'asc' }
      }) : [],
      manage || submitHours ? prisma.siteUpdate.findMany({
        where: manage ? { taskId: task.id } : {
          taskId: task.id,
          OR: [
            { status: 'APPROVED', isCurrent: true },
            { authorId: Number(req.actor.sub) }
          ]
        },
        select: {
          id: true, allocationId: true, status: true, workDate: true, recordedHours: true,
          progressPercent: true, actualFinishDate: true, note: true, supersedesId: true, authorId: true,
          decisionReason: true, isCurrent: true
        },
        orderBy: { id: 'asc' }
      }) : [],
      manage ? prisma.allocation.findMany({
        where: { taskId: task.id },
        select: {
          id: true, workDate: true, allocatedHours: true, status: true,
          replacesId: true, reason: true, createdAt: true,
          worker: { select: { label: true, sharedId: true } }
        },
        orderBy: { id: 'asc' }
      }) : []
    ])
    const allocationEvents = manage && allocationHistory.length
      ? await prisma.provenanceEvent.findMany({
        where: { entityType: 'Allocation', entityId: { in: allocationHistory.map(row => row.id) } },
        select: {
          entityId: true, action: true, reason: true, occurredAt: true,
          actor: { select: { loginLabel: true } }
        },
        orderBy: { id: 'asc' }
      }) : []
    const planHistory = manage ? await prisma.provenanceEvent.findMany({
      where: { entityType: 'Task', entityId: task.id, action: 'WORKING_PLAN_REVISED' },
      select: { action: true, fromState: true, toState: true, reason: true, occurredAt: true,
        actor: { select: { loginLabel: true } } }, orderBy: { id: 'desc' }
    }) : []
    const workerDayTotals = new Map()
    if (manage && allocations.length) {
      const sameDayAllocations = await prisma.allocation.findMany({
        where: {
          status: 'APPROVED',
          OR: allocations.map(row => ({ workerId: row.workerId, workDate: row.workDate }))
        },
        select: { workerId: true, workDate: true, allocatedHours: true }
      })
      for (const row of sameDayAllocations) {
        const key = `${row.workerId}:${row.workDate.toISOString().slice(0, 10)}`
        workerDayTotals.set(key, Math.round(((workerDayTotals.get(key) || 0) + Number(row.allocatedHours)) * 100) / 100)
      }
    }
    const latestSnapshot = baselines[0]?.tasks[0] || null
    const workerById = new Map(workers.map(row => [row.id, row]))
    const enrichedAllocations = allocations.map(({ workerId, ...row }) => {
      if (!manage) return row
      const workerRow = workerById.get(workerId)
      const dateKey = row.workDate.toISOString().slice(0, 10)
      const outsideApproved = !latestSnapshot || latestSnapshot.isMilestone || row.workDate < latestSnapshot.startDate || row.workDate > latestSnapshot.finishDate
      const missingSkill = workerRow ? task.skills.some(reqSkill => !workerRow.skills.some(ws => ws.skillId === reqSkill.skillId)) : false
      const availRow = workerRow?.availability.find(dayRow => dayRow.workDate.toISOString().slice(0, 10) === dateKey)
      const cap = availRow && workerRow ? Math.min(Number(availRow.availableHours), Number(workerRow.dailyCapacityHours)) : null
      const dayTotal = workerDayTotals.get(`${workerId}:${dateKey}`) || Number(row.allocatedHours)
      const flags = [
        ...(outsideApproved ? ['OUTSIDE_APPROVED_DATES'] : []),
        ...(missingSkill ? ['SKILL_MISMATCH'] : []),
        ...(!availRow ? ['AVAILABILITY_UNKNOWN'] : []),
        ...(cap !== null && Math.round(dayTotal * 100) > Math.round(cap * 100) ? ['OVER_CAPACITY'] : [])
      ]
      return { ...row, flags }
    })
    res.json({
      task: { ...task, skillNames: task.skills.map(row => row.skill.name) },
      baselines: baselines.map(({ tasks, dependencies, ...baseline }) => ({ ...baseline,
        taskSnapshot: tasks[0] || null,
        predecessorIds: dependencies.map(edge => taskRefById.get(edge.predecessorId) || String(edge.predecessorId))
      })), allocations: enrichedAllocations,
      workers: workers.map(row => ({
        sharedId: row.sharedId, label: row.label, dailyCapacityHours: Number(row.dailyCapacityHours),
        skills: row.skills.map(item => item.skill.name),
        availability: row.availability.map(day => ({ workDate: day.workDate, availableHours: Number(day.availableHours) }))
      })), planHistory,
      allocationHistory: allocationHistory.map(row => ({
        ...row, events: allocationEvents.filter(event => event.entityId === row.id)
      })),
      permissions: { plan: manage, allocate: manage, submitHours, approveHours: manage },
      updates: updates.map(({ authorId, ...update }) => ({
        ...update, canApprove: manage && update.status === 'SUBMITTED' && authorId !== Number(req.actor.sub)
      }))
    })
  } catch (e) { next(e) }
})

router.get('/tasks/:taskId', async (req, res, next) => {
  try {
    const task = await prisma.task.findUnique({ where: lookup(req.params.taskId), include: { predecessors: { include: { predecessor: true } }, skills: true } })
    if (!task) return res.status(404).json({ error: { code: 'TASK_NOT_FOUND', message: 'Task not found' } })
    await requireProject(req.actor, task.projectId)
    res.json(task)
  } catch (e) { next(e) }
})

router.patch('/tasks/:taskId', async (req, res, next) => {
  try {
    const task = await prisma.task.findUnique({ where: lookup(req.params.taskId), include: { predecessors: true, skills: true } })
    if (!task) return res.status(404).json({ error: { code: 'TASK_NOT_FOUND', message: 'Task not found' } })
    await requireProject(req.actor, task.projectId, ['PROJECT_MANAGER'])
    if (task.status !== 'WORKING') throw Object.assign(new Error('This activity has been removed from the schedule. Add it back before changing it.'), { status: 409, code: 'PLAN_TASK_INACTIVE' })
    const { start, finish } = validateTaskDates({ startDate: req.body.startDate ?? task.startDate, finishDate: req.body.finishDate ?? task.finishDate, isMilestone: req.body.isMilestone ?? task.isMilestone })
    const title = req.body.title === undefined ? task.title : String(req.body.title).trim()
    if (!title) throw bad('Enter an activity title.')
    const proposed = { title, startDate: start, finishDate: finish, isMilestone: req.body.isMilestone ?? task.isMilestone }
    const predecessorIds = req.body.predecessorIds ?? task.predecessors.map(edge => edge.predecessorId)
    const saved = await prisma.$transaction(async tx => {
      // Validate dependencies and active assignments before writing the plan and its provenance together.
      const ids = await validateSkills(tx, req.body.skillIds ?? task.skills.map(row => row.skillId))
      const allocations = await tx.allocation.findMany({ where: { taskId: task.id, status: 'APPROVED' }, include: { worker: { include: { skills: true } } } })
      if (proposed.isMilestone && allocations.length) {
        throw bad(`This cannot become a milestone while workers are booked on it. Cancel the booking for ${allocations[0].worker.label} on ${readableDate(allocations[0].workDate)} first.`, 'BOOKING_CONFLICT')
      }
      const mismatch = allocations.find(row => ids.some(id => !row.worker.skills.some(skill => skill.skillId === id)))
      if (mismatch) throw bad(`${mismatch.worker.label}, booked on ${readableDate(mismatch.workDate)}, does not have the trades you are adding. Change or cancel that booking first.`, 'BOOKING_CONFLICT')
      const predecessors = await validateDependencies(tx, task.projectId, task.id, predecessorIds, proposed)
      const conflict = await tx.allocation.findFirst({
        where: { taskId: task.id, status: 'APPROVED', OR: [{ workDate: { lt: start } }, { workDate: { gt: finish } }] },
        orderBy: [{ workDate: 'asc' }, { id: 'asc' }],
        select: { id: true, workDate: true, worker: { select: { label: true } } }
      })
      if (conflict) {
        const workDate = conflict.workDate.toISOString().slice(0, 10)
        throw bad(`${conflict.worker.label} is booked on ${readableDate(conflict.workDate)}, which is outside the new dates. Widen the dates to include it, or change the booking first.`, 'BOOKING_CONFLICT')
      }
      await tx.taskDependency.deleteMany({ where: { successorId: task.id } })
      if (predecessors.length) await tx.taskDependency.createMany({ data: predecessors.map(pred => ({ predecessorId: pred.id, successorId: task.id })) })
      await tx.taskSkill.deleteMany({ where: { taskId: task.id } })
      if (ids.length) await tx.taskSkill.createMany({ data: ids.map(skillId => ({ taskId: task.id, skillId })) })
      const updated = await tx.task.update({ where: { id: task.id }, data: proposed, include: { predecessors: { include: { predecessor: true } }, skills: true } })
      const snapshot = (row, ids) => JSON.stringify({ title: row.title,
        startDate: row.startDate.toISOString().slice(0, 10), finishDate: row.finishDate.toISOString().slice(0, 10),
        isMilestone: row.isMilestone, predecessorIds: ids, skillIds: row.skills?.map(skill => skill.skillId) || [] })
      await tx.provenanceEvent.create({ data: {
        entityType: 'Task', entityId: task.id, action: 'WORKING_PLAN_REVISED', actorId: Number(req.actor.sub),
        reason: typeof req.body.reason === 'string' ? req.body.reason.trim() || null : null,
        fromState: snapshot(task, task.predecessors.map(edge => edge.predecessorId)),
        toState: snapshot(updated, predecessors.map(row => row.id))
      } })
      return updated
    })
    res.json(saved)
  } catch (e) { next(e) }
})

router.post('/projects/:projectId/tasks', async (req, res, next) => {
  try {
    const project = await prisma.project.findUnique({ where: lookup(req.params.projectId) })
    if (!project) return res.status(404).json({ error: { code: 'PROJECT_NOT_FOUND', message: 'Project not found' } })
    const projectId = project.id
    // Only a project manager can add activities to the selected project.
    await requireProject(req.actor, projectId, ['PROJECT_MANAGER'])
    const { taskCode, title, description, startDate, finishDate, isMilestone = false, predecessorIds = [], skillIds = [] } = req.body
    if (typeof taskCode !== 'string' || !/^T\d{3,}$/.test(taskCode) ||
        typeof title !== 'string' || !title.trim()) throw bad('Enter an activity ID like T107 and a title.')
    if (await prisma.task.findUnique({ where: { sharedId: taskCode } })) {
      throw Object.assign(new Error('An activity with this ID already exists. Use a different ID.'), { status: 409, code: 'TASK_EXISTS' })
    }
    const { start, finish } = validateTaskDates({ startDate, finishDate, isMilestone })
    // Create the task, skills and predecessor links as one atomic operation.
    const task = await prisma.$transaction(async tx => {
      const ids = await validateSkills(tx, skillIds)
      const created = await tx.task.create({ data: { projectId, sharedId: taskCode, taskCode, title: title.trim(), description, startDate: start, finishDate: finish, isMilestone } })
      if (ids.length) await tx.taskSkill.createMany({ data: ids.map(skillId => ({ taskId: created.id, skillId })) })
      const predecessors = await validateDependencies(tx, projectId, created.id, predecessorIds, created)
      if (predecessors.length) await tx.taskDependency.createMany({ data: predecessors.map(pred => ({ predecessorId: pred.id, successorId: created.id })) })
      return created
    })
    res.status(201).json(task)
  } catch (e) { next(e) }
})

router.post('/tasks/:taskId/inactivate', async (req, res, next) => {
  try {
    const task = await prisma.task.findUnique({ where: lookup(req.params.taskId) })
    if (!task) return res.status(404).json({ error: { code: 'TASK_NOT_FOUND', message: 'Task not found' } })
    await requireProject(req.actor, task.projectId, ['PROJECT_MANAGER'])
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : ''
    if (!reason) throw bad('Say why you are removing this activity from the schedule.')
    const saved = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${task.id} FOR UPDATE`
      const current = await tx.task.findUniqueOrThrow({ where: { id: task.id } })
      if (current.status !== 'WORKING') throw Object.assign(new Error('This activity is already removed from the schedule.'), { status: 409, code: 'PLAN_TASK_INACTIVE' })
      const successors = await tx.taskDependency.count({ where: { predecessorId: task.id, successor: { status: 'WORKING' } } })
      if (successors) throw bad('Other activities start after this one. Change or remove those first, then remove this one.')
      const result = await tx.task.update({ where: { id: task.id }, data: { status: 'INACTIVE' } })
      await tx.provenanceEvent.create({ data: {
        entityType: 'Task', entityId: task.id, action: 'INACTIVATED',
        fromState: 'WORKING', toState: 'INACTIVE', actorId: Number(req.actor.sub), reason
      } })
      return result
    })
    res.json(saved)
  } catch (error) { next(error) }
})

router.post('/tasks/:taskId/reactivate', async (req, res, next) => {
  try {
    const task = await prisma.task.findUnique({ where: lookup(req.params.taskId) })
    if (!task) return res.status(404).json({ error: { code: 'TASK_NOT_FOUND', message: 'Task not found' } })
    await requireProject(req.actor, task.projectId, ['PROJECT_MANAGER'])
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : ''
    if (!reason) throw bad('Say why you are adding this activity back.')
    const saved = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${task.id} FOR UPDATE`
      const current = await tx.task.findUniqueOrThrow({ where: { id: task.id }, include: { predecessors: true } })
      if (current.status === 'WORKING') throw Object.assign(new Error('This activity is already on the schedule.'), { status: 409, code: 'TASK_WORKING' })
      await validateDependencies(tx, current.projectId, current.id, current.predecessors.map(edge => edge.predecessorId), current)
      const result = await tx.task.update({ where: { id: task.id }, data: { status: 'WORKING' } })
      await tx.provenanceEvent.create({ data: {
        entityType: 'Task', entityId: task.id, action: 'REACTIVATED',
        fromState: 'INACTIVE', toState: 'WORKING', actorId: Number(req.actor.sub), reason
      } })
      return result
    })
    res.json(saved)
  } catch (error) { next(error) }
})

router.post('/projects/:projectId/baselines', async (req, res, next) => {
  try {
    const project = await prisma.project.findUnique({ where: lookup(req.params.projectId) })
    if (!project) return res.status(404).json({ error: { code: 'PROJECT_NOT_FOUND', message: 'Project not found' } })
    const projectId = project.id
    await requireProject(req.actor, projectId, ['PROJECT_MANAGER'])
    const baseline = await prisma.$transaction(async tx => {
      // Serialize approvals per project so simultaneous requests cannot create competing versions.
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${projectId} FOR UPDATE`
      const tasks = await tx.task.findMany({ where: { projectId, status: 'WORKING' }, orderBy: { id: 'asc' } })
      if (!tasks.length) throw bad('Add at least one active activity before approving the schedule.')
      tasks.forEach(validateTaskDates)
      const dependencies = await tx.taskDependency.findMany({ where: { successor: { projectId } } })
      try { assertAcyclic(dependencies) } catch (e) {
        const activities = e.details?.taskIds?.map(id => {
          const task = tasks.find(row => row.id === id)
          return { id: task?.sharedId || task?.taskCode || String(id), title: task?.title || '' }
        })
        throw bad(e.message, e.code, activities ? { activities } : e.details)
      }
      const map = new Map(tasks.map(t => [t.id, t]))
      for (const edge of dependencies) {
        const a = map.get(edge.predecessorId), b = map.get(edge.successorId)
        if (!a || !b) throw bad('An activity that must finish first is inactive or missing. Remove it from “Must follow” or add it back.', 'INVALID_DEPENDENCY')
        const earliest = a.finishDate.valueOf() + (a.isMilestone ? 0 : 86400000)
        if (b.startDate.valueOf() < earliest) throw bad('A successor starts before its predecessor permits', 'DEPENDENCY_DATE_CONFLICT', {
          predecessor: { id: a.sharedId || a.taskCode, title: a.title, finishDate: a.finishDate.toISOString().slice(0, 10) },
          successor: { id: b.sharedId || b.taskCode, title: b.title, startDate: b.startDate.toISOString().slice(0, 10) },
          earliestStart: new Date(earliest).toISOString().slice(0, 10)
        })
      }
      const latest = await tx.baseline.findFirst({
        where: { projectId }, orderBy: { versionNo: 'desc' },
        include: { tasks: true, dependencies: true }
      })
      const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : ''
      if (latest && !reason) throw bad('Add a note explaining what changed in this version.')
      if (latest) {
        const currentTasks = tasks.map(task => ({
          taskId: task.id, taskCode: task.taskCode, title: task.title,
          startDate: task.startDate.toISOString(), finishDate: task.finishDate.toISOString(),
          isMilestone: task.isMilestone
        }))
        const previousTasks = latest.tasks.map(task => ({
          taskId: task.taskId, taskCode: task.taskCode, title: task.title,
          startDate: task.startDate.toISOString(), finishDate: task.finishDate.toISOString(),
          isMilestone: task.isMilestone
        })).sort((a, b) => a.taskId - b.taskId)
        const currentDependencies = dependencies.map(edge => `${edge.predecessorId}>${edge.successorId}`).sort()
        const previousDependencies = latest.dependencies.map(edge => `${edge.predecessorId}>${edge.successorId}`).sort()
        if (JSON.stringify(currentTasks) === JSON.stringify(previousTasks) &&
            JSON.stringify(currentDependencies) === JSON.stringify(previousDependencies)) {
          throw Object.assign(new Error(`The working schedule has not changed since baseline version ${latest.versionNo}`), {
            status: 409, code: 'BASELINE_UNCHANGED'
          })
        }
      }
      const created = await tx.baseline.create({ data: { projectId, versionNo: (latest?.versionNo ?? 0) + 1, previousBaselineId: latest?.id, approvedById: Number(req.actor.sub), reason: reason || null } })
      await tx.baselineTask.createMany({ data: tasks.map(task => ({ baselineId: created.id, taskId: task.id, taskCode: task.taskCode, title: task.title, startDate: task.startDate, finishDate: task.finishDate, isMilestone: task.isMilestone })) })
      if (dependencies.length) await tx.baselineDependency.createMany({ data: dependencies.map(edge => ({ baselineId: created.id, predecessorId: edge.predecessorId, successorId: edge.successorId })) })
      await tx.$executeRaw`UPDATE "Baseline" SET "sealedAt" = CURRENT_TIMESTAMP WHERE id = ${created.id}`
      return tx.baseline.findUnique({ where: { id: created.id }, include: { tasks: true, dependencies: true } })
    })
    res.status(201).json(baseline)
  } catch (e) { next(e) }
})
module.exports = router
