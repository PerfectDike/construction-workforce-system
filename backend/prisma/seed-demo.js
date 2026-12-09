require('dotenv').config({ quiet: true })
const { randomUUID } = require('crypto')
const bcrypt = require('bcryptjs')
const { PrismaClient } = require('@prisma/client')
const { PrismaPg } = require('@prisma/adapter-pg')
const fixture = require('../../data/fictional-construction-projects.json')
const workforce = require('../../data/fictional-workers.json')

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) })
const toUtcDate = value => new Date(`${value}T00:00:00.000Z`)
const roleMap = { manager: 'PROJECT_MANAGER', site_officer: 'SITE_OFFICER', viewer: 'VIEWER' }

function weekdaysBetween(startIso, endIso) {
  const dates = []
  let ms = Date.parse(`${startIso}T00:00:00.000Z`)
  const endMs = Date.parse(`${endIso}T00:00:00.000Z`)
  while (ms <= endMs) {
    const d = new Date(ms)
    const dow = d.getUTCDay()
    if (dow !== 0 && dow !== 6) dates.push(d.toISOString().slice(0, 10))
    ms += 86400000
  }
  return dates
}

const DEMO_SKILLS = [
  'general', 'drainage', 'paving', 'survey', 'electrical',
  'painting', 'carpentry', 'plumbing', 'roofing'
]

const EXTRA_WORKERS = [
  { workerId: 'W005', name: "Liam O'Connor", capacity: 8, skills: ['drainage', 'plumbing', 'general'] },
  { workerId: 'W006', name: 'Hannah Patel', capacity: 8, skills: ['carpentry', 'general'] },
  { workerId: 'W007', name: 'Marcus Vance', capacity: 8, skills: ['paving', 'drainage'] },
  { workerId: 'W008', name: 'Elena Rostova', capacity: 7.5, skills: ['electrical', 'plumbing'] },
  { workerId: 'W009', name: 'David Mensah', capacity: 8, skills: ['roofing', 'carpentry', 'general'] },
  { workerId: 'W010', name: 'Chloe Fraser', capacity: 6, skills: ['painting', 'carpentry'] },
  { workerId: 'W011', name: 'Noah Kowalski', capacity: 8, skills: ['survey', 'general', 'paving'] },
  { workerId: 'W012', name: 'Fatima Al-Mansoor', capacity: 8, skills: ['electrical', 'general'] }
]

const EXTRA_USERS = [
  { sharedId: 'U005', email: 'elena.site@example.test', roleName: 'SITE_OFFICER' },
  { sharedId: 'U006', email: 'arthur.client@example.test', roleName: 'VIEWER' }
]

const EXTRA_MEMBERSHIPS = [
  { email: 'morgan.ellis@example.test', projectId: 'P003', roleName: 'PROJECT_MANAGER' },
  { email: 'morgan.ellis@example.test', projectId: 'P004', roleName: 'PROJECT_MANAGER' },
  { email: 'jordan.bell@example.test', projectId: 'P004', roleName: 'PROJECT_MANAGER' },
  { email: 'casey.lane@example.test', projectId: 'P003', roleName: 'SITE_OFFICER' },
  { email: 'casey.lane@example.test', projectId: 'P004', roleName: 'SITE_OFFICER' },
  { email: 'elena.site@example.test', projectId: 'P003', roleName: 'SITE_OFFICER' },
  { email: 'elena.site@example.test', projectId: 'P004', roleName: 'SITE_OFFICER' },
  { email: 'robin.dale@example.test', projectId: 'P002', roleName: 'VIEWER' },
  { email: 'robin.dale@example.test', projectId: 'P003', roleName: 'VIEWER' },
  { email: 'robin.dale@example.test', projectId: 'P004', roleName: 'VIEWER' },
  { email: 'arthur.client@example.test', projectId: 'P002', roleName: 'VIEWER' },
  { email: 'arthur.client@example.test', projectId: 'P003', roleName: 'VIEWER' }
]

const EXTRA_TASKS = [
  // P003: Maple Avenue Residential Extension (active November to December 2026 schedule)
  {
    taskId: 'T301', projectId: 'P003', title: 'Site clearance and survey setting out',
    startDate: '2026-11-23', finishDate: '2026-11-24', isMilestone: false,
    skills: ['survey'], predecessors: []
  },
  {
    taskId: 'T302', projectId: 'P003', title: 'Excavate and pour strip foundations',
    startDate: '2026-11-25', finishDate: '2026-11-27', isMilestone: false,
    skills: ['drainage'], predecessors: ['T301']
  },
  {
    taskId: 'T303', projectId: 'P003', title: 'Erect timber frame and roof trusses',
    startDate: '2026-11-30', finishDate: '2026-12-04', isMilestone: false,
    skills: ['carpentry'], predecessors: ['T302']
  },
  {
    taskId: 'T304', projectId: 'P003', title: 'Install roof covering and rainwater goods',
    startDate: '2026-12-07', finishDate: '2026-12-10', isMilestone: false,
    skills: ['roofing'], predecessors: ['T303']
  },
  {
    taskId: 'T305', projectId: 'P003', title: 'First fix plumbing and electrical services',
    startDate: '2026-12-11', finishDate: '2026-12-15', isMilestone: false,
    skills: ['plumbing', 'electrical'], predecessors: ['T304']
  },
  {
    taskId: 'T306', projectId: 'P003', title: 'Lay rear garden patio paving',
    startDate: '2026-12-11', finishDate: '2026-12-16', isMilestone: false,
    skills: ['paving'], predecessors: ['T304']
  },
  {
    taskId: 'T307', projectId: 'P003', title: 'Weatherproof structural shell sign-off',
    startDate: '2026-12-18', finishDate: '2026-12-18', isMilestone: true,
    skills: [], predecessors: ['T305', 'T306']
  },
  // P004: Pine Crescent Office Fit-Out (drafted working schedule ready for baseline approval demo)
  {
    taskId: 'T401', projectId: 'P004', title: 'Laser level survey and partition layout',
    startDate: '2026-12-07', finishDate: '2026-12-08', isMilestone: false,
    skills: ['survey'], predecessors: []
  },
  {
    taskId: 'T402', projectId: 'P004', title: 'Construct acoustic timber stud partitions',
    startDate: '2026-12-09', finishDate: '2026-12-11', isMilestone: false,
    skills: ['carpentry'], predecessors: ['T401']
  },
  {
    taskId: 'T403', projectId: 'P004', title: 'Concealed power and data containment',
    startDate: '2026-12-14', finishDate: '2026-12-16', isMilestone: false,
    skills: ['electrical'], predecessors: ['T402']
  },
  {
    taskId: 'T404', projectId: 'P004', title: 'Staff tea-point plumbing installation',
    startDate: '2026-12-14', finishDate: '2026-12-15', isMilestone: false,
    skills: ['plumbing'], predecessors: ['T402']
  },
  {
    taskId: 'T405', projectId: 'P004', title: 'Mist coat and internal wall finishes',
    startDate: '2026-12-17', finishDate: '2026-12-21', isMilestone: false,
    skills: ['painting'], predecessors: ['T403', 'T404']
  },
  {
    taskId: 'T406', projectId: 'P004', title: 'Office fit-out pre-handover inspection',
    startDate: '2026-12-22', finishDate: '2026-12-22', isMilestone: true,
    skills: [], predecessors: ['T405']
  }
]

async function ensureBaseline(db, projectId, approverId, reason) {
  const existing = await db.baseline.findFirst({
    where: { projectId },
    orderBy: { versionNo: 'desc' },
    include: { tasks: true }
  })
  if (existing) return existing
  const tasks = await db.task.findMany({ where: { projectId, status: 'WORKING' }, orderBy: { id: 'asc' } })
  if (!tasks.length) return null
  const dependencies = await db.taskDependency.findMany({ where: { successor: { projectId } } })
  const created = await db.baseline.create({
    data: { projectId, versionNo: 1, approvedById: approverId, reason }
  })
  await db.baselineTask.createMany({
    data: tasks.map(task => ({
      baselineId: created.id,
      taskId: task.id,
      taskCode: task.taskCode,
      title: task.title,
      startDate: task.startDate,
      finishDate: task.finishDate,
      isMilestone: task.isMilestone
    }))
  })
  if (dependencies.length) {
    await db.baselineDependency.createMany({
      data: dependencies.map(edge => ({
        baselineId: created.id,
        predecessorId: edge.predecessorId,
        successorId: edge.successorId
      }))
    })
  }
  await db.$executeRaw`UPDATE "Baseline" SET "sealedAt" = CURRENT_TIMESTAMP WHERE id = ${created.id}`
  return db.baseline.findUnique({ where: { id: created.id }, include: { tasks: true } })
}

async function ensureAllocation(db, { workerId, taskId, workDate, hours }) {
  const day = toUtcDate(workDate)
  const existing = await db.allocation.findFirst({
    where: { workerId, taskId, workDate: day, status: 'APPROVED' }
  })
  if (existing) return existing
  return db.allocation.create({
    data: { workerId, taskId, workDate: day, allocatedHours: hours, status: 'APPROVED' }
  })
}

async function ensureSiteUpdate(db, {
  taskId, allocationId = null, workDate, recordedHours = null,
  progressPercent = null, actualFinishDate = null, note = null,
  authorId, approverId = null
}) {
  const day = toUtcDate(workDate)
  const where = allocationId
    ? { allocationId, status: { in: ['SUBMITTED', 'APPROVED'] } }
    : { taskId, allocationId: null, workDate: day, status: { in: ['SUBMITTED', 'APPROVED'] } }
  const existing = await db.siteUpdate.findFirst({ where })
  if (existing) return existing
  const approved = Boolean(approverId)
  const created = await db.siteUpdate.create({
    data: {
      entryKey: randomUUID(),
      taskId,
      allocationId,
      authorId,
      approvedById: approverId,
      workDate: day,
      recordedHours,
      progressPercent,
      actualFinishDate: actualFinishDate ? toUtcDate(actualFinishDate) : null,
      note,
      status: approved ? 'APPROVED' : 'SUBMITTED',
      isCurrent: approved
    }
  })
  if (approved) {
    await db.provenanceEvent.create({
      data: {
        entityType: 'SiteUpdate',
        entityId: created.id,
        action: 'APPROVED',
        fromState: 'SUBMITTED',
        toState: 'APPROVED',
        actorId: approverId
      }
    })
  }
  return created
}

async function main() {
  const hash = await bcrypt.hash('DemoPass123!', 10)

  await prisma.$transaction(async db => {
    // 1. Roles
    const rolesByName = {}
    for (const name of ['ADMIN', 'PROJECT_MANAGER', 'SITE_OFFICER', 'VIEWER']) {
      rolesByName[name] = await db.role.upsert({ where: { name }, create: { name }, update: {} })
    }

    // 2. Projects (P001 to P004)
    const projects = {}
    for (const row of fixture.projects) {
      projects[row.projectId] = await db.project.upsert({
        where: { sharedId: row.projectId },
        create: { sharedId: row.projectId, name: row.name, description: row.description },
        update: { name: row.name, description: row.description }
      })
    }

    // 3. Users
    const usersByEmail = {}
    for (const row of fixture.users) {
      const membership = fixture.memberships.find(m => m.userId === row.userId)
      const role = rolesByName[roleMap[membership.role]]
      const user = await db.user.upsert({
        where: { sharedId: row.userId },
        create: { sharedId: row.userId, loginLabel: row.email, passwordHash: hash, roleId: role.id },
        update: {}
      })
      usersByEmail[user.loginLabel] = user
    }
    const adminUser = await db.user.upsert({
      where: { loginLabel: 'alex.admin@example.test' },
      create: { loginLabel: 'alex.admin@example.test', passwordHash: hash, roleId: rolesByName.ADMIN.id },
      update: {}
    })
    usersByEmail[adminUser.loginLabel] = adminUser

    for (const extra of EXTRA_USERS) {
      const user = await db.user.upsert({
        where: { loginLabel: extra.email },
        create: {
          sharedId: extra.sharedId,
          loginLabel: extra.email,
          passwordHash: hash,
          roleId: rolesByName[extra.roleName].id
        },
        update: {}
      })
      usersByEmail[user.loginLabel] = user
    }

    // 4. Memberships
    for (const row of fixture.memberships) {
      const fixtureUser = fixture.users.find(u => u.userId === row.userId)
      const userId = usersByEmail[fixtureUser.email].id
      const projectId = projects[row.projectId].id
      await db.projectMembership.upsert({
        where: { userId_projectId: { userId, projectId } },
        create: { userId, projectId, roleName: roleMap[row.role] },
        update: {}
      })
    }
    for (const item of EXTRA_MEMBERSHIPS) {
      const userId = usersByEmail[item.email].id
      const projectId = projects[item.projectId].id
      await db.projectMembership.upsert({
        where: { userId_projectId: { userId, projectId } },
        create: { userId, projectId, roleName: item.roleName },
        update: { roleName: item.roleName }
      })
    }

    // 5. Skills
    const skills = {}
    const allSkillNames = new Set([
      ...DEMO_SKILLS,
      ...fixture.tasks.map(t => t.requiredSkill).filter(Boolean),
      ...workforce.workers.flatMap(w => w.skills)
    ])
    for (const name of allSkillNames) {
      skills[name] = await db.skill.upsert({ where: { name }, create: { name }, update: {} })
    }

    // 6. Base tasks (P001 & P002) and Demo tasks (P003 & P004)
    const tasks = {}
    for (const row of fixture.tasks) {
      const projectId = projects[row.projectId].id
      const plan = fixture.baselineTasks.find(p => p.taskId === row.taskId)
      tasks[row.taskId] = await db.task.upsert({
        where: { sharedId: row.taskId },
        create: {
          sharedId: row.taskId,
          projectId,
          taskCode: row.taskId,
          title: row.name,
          startDate: toUtcDate(plan.plannedStart),
          finishDate: toUtcDate(plan.plannedFinish),
          isMilestone: row.isMilestone
        },
        update: {}
      })
      if (row.requiredSkill) {
        const taskId = tasks[row.taskId].id
        const skillId = skills[row.requiredSkill].id
        await db.taskSkill.upsert({ where: { taskId_skillId: { taskId, skillId } }, create: { taskId, skillId }, update: {} })
      }
    }

    for (const row of EXTRA_TASKS) {
      const projectId = projects[row.projectId].id
      tasks[row.taskId] = await db.task.upsert({
        where: { sharedId: row.taskId },
        create: {
          sharedId: row.taskId,
          projectId,
          taskCode: row.taskId,
          title: row.title,
          startDate: toUtcDate(row.startDate),
          finishDate: toUtcDate(row.finishDate),
          isMilestone: row.isMilestone
        },
        update: {}
      })
      for (const skillName of row.skills) {
        const taskId = tasks[row.taskId].id
        const skillId = skills[skillName].id
        await db.taskSkill.upsert({ where: { taskId_skillId: { taskId, skillId } }, create: { taskId, skillId }, update: {} })
      }
    }

    for (const row of fixture.tasks) {
      for (const predCode of row.predecessorTaskIds) {
        const predecessorId = tasks[predCode].id
        const successorId = tasks[row.taskId].id
        await db.taskDependency.upsert({
          where: { predecessorId_successorId: { predecessorId, successorId } },
          create: { predecessorId, successorId },
          update: {}
        })
      }
    }
    for (const row of EXTRA_TASKS) {
      for (const predCode of row.predecessors) {
        const predecessorId = tasks[predCode].id
        const successorId = tasks[row.taskId].id
        await db.taskDependency.upsert({
          where: { predecessorId_successorId: { predecessorId, successorId } },
          create: { predecessorId, successorId },
          update: {}
        })
      }
    }

    // 7. Workers (W001 to W012)
    const workers = {}
    for (const row of workforce.workers) {
      workers[row.workerId] = await db.worker.upsert({
        where: { sharedId: row.workerId },
        create: { sharedId: row.workerId, label: row.name, dailyCapacityHours: 8 },
        update: {}
      })
      for (const skillName of row.skills) {
        await db.workerSkill.upsert({
          where: { workerId_skillId: { workerId: workers[row.workerId].id, skillId: skills[skillName].id } },
          create: { workerId: workers[row.workerId].id, skillId: skills[skillName].id },
          update: {}
        })
      }
    }
    for (const row of EXTRA_WORKERS) {
      workers[row.workerId] = await db.worker.upsert({
        where: { sharedId: row.workerId },
        create: { sharedId: row.workerId, label: row.name, dailyCapacityHours: row.capacity },
        update: { label: row.name, dailyCapacityHours: row.capacity }
      })
      for (const skillName of row.skills) {
        await db.workerSkill.upsert({
          where: { workerId_skillId: { workerId: workers[row.workerId].id, skillId: skills[skillName].id } },
          create: { workerId: workers[row.workerId].id, skillId: skills[skillName].id },
          update: {}
        })
      }
    }

    // 8. Rich weekday availability across November and December 2026 (without lowering any existing records)
    const demoWeekdays = weekdaysBetween('2026-11-02', '2026-12-23')
    for (const row of workforce.availability) {
      const workerId = workers[row.workerId].id
      const workDate = toUtcDate(row.date)
      await db.workerAvailability.upsert({
        where: { workerId_workDate: { workerId, workDate } },
        create: { workerId, workDate, availableHours: row.availableHours },
        update: {}
      })
    }
    for (const workerObj of Object.values(workers)) {
      const defaultHours = Number(workerObj.dailyCapacityHours)
      const existingRows = await db.workerAvailability.findMany({
        where: { workerId: workerObj.id },
        select: { workDate: true }
      })
      const existingSet = new Set(existingRows.map(r => r.workDate.toISOString().slice(0, 10)))
      const missingDates = demoWeekdays.filter(d => !existingSet.has(d))
      if (missingDates.length) {
        await db.workerAvailability.createMany({
          data: missingDates.map(d => ({
            workerId: workerObj.id,
            workDate: toUtcDate(d),
            availableHours: defaultHours
          })),
          skipDuplicates: true
        })
      }
    }

    // 9. Ensure approved baselines on P001, P002, and P003 (leaving P004 ready for live schedule-approval demo)
    const managerId = usersByEmail['morgan.ellis@example.test'].id
    const jordanId = usersByEmail['jordan.bell@example.test'].id
    const caseyId = usersByEmail['casey.lane@example.test'].id
    const elenaId = usersByEmail['elena.site@example.test'].id

    const b1 = await ensureBaseline(db, projects.P001.id, managerId, 'Initial community hall refurbishment baseline')
    const b2 = await ensureBaseline(db, projects.P002.id, jordanId, 'Initial retail unit refurbishment baseline')
    const b3 = await ensureBaseline(db, projects.P003.id, managerId, 'Initial residential extension baseline')

    // Helper to check if a date falls inside the project's latest approved snapshot for a task
    const latestBaselineFor = async projectId => db.baseline.findFirst({
      where: { projectId },
      orderBy: { versionNo: 'desc' },
      include: { tasks: true }
    })
    const [latestP1, latestP2, latestP3] = await Promise.all([
      latestBaselineFor(projects.P001.id),
      latestBaselineFor(projects.P002.id),
      latestBaselineFor(projects.P003.id)
    ])

    const dateInSnapshot = (baseline, taskId, isoDate) => {
      const snap = baseline?.tasks.find(t => t.taskId === taskId)
      if (!snap || snap.isMilestone) return false
      const d = toUtcDate(isoDate)
      return d >= snap.startDate && d <= snap.finishDate
    }

    // 10. Realistic allocations & site updates across P001, P002, and P003
    if (dateInSnapshot(latestP1, tasks.T101.id, '2026-11-02')) {
      const a101 = await ensureAllocation(db, { workerId: workers.W003.id, taskId: tasks.T101.id, workDate: '2026-11-02', hours: 8 })
      await ensureSiteUpdate(db, {
        taskId: tasks.T101.id, allocationId: a101.id, workDate: '2026-11-02',
        recordedHours: 8, progressPercent: 100, actualFinishDate: '2026-11-03',
        note: 'Site hoarding, welfare cabin, and temporary fencing completed on schedule.',
        authorId: caseyId, approverId: managerId
      })
    }
    if (dateInSnapshot(latestP1, tasks.T105.id, '2026-11-05')) {
      const a105 = await ensureAllocation(db, { workerId: workers.W006.id, taskId: tasks.T105.id, workDate: '2026-11-05', hours: 7 })
      await ensureSiteUpdate(db, {
        taskId: tasks.T105.id, allocationId: a105.id, workDate: '2026-11-05',
        recordedHours: 6.5, progressPercent: 65,
        note: 'Replaced damaged timber posts along northern boundary; rails remaining.',
        authorId: caseyId, approverId: managerId
      })
    }
    if (dateInSnapshot(latestP1, tasks.T103.id, '2026-11-11')) {
      const a103 = await ensureAllocation(db, { workerId: workers.W007.id, taskId: tasks.T103.id, workDate: '2026-11-11', hours: 8 })
      await ensureSiteUpdate(db, {
        taskId: tasks.T103.id, allocationId: a103.id, workDate: '2026-11-11',
        recordedHours: 7.5, progressPercent: 50,
        note: 'Sub-base compacted and half of courtyardpermeable pavers laid.',
        authorId: caseyId, approverId: null // Left awaiting manager approval
      })
    }

    if (dateInSnapshot(latestP2, tasks.T201.id, '2026-11-03')) {
      const a201 = await ensureAllocation(db, { workerId: workers.W011.id, taskId: tasks.T201.id, workDate: '2026-11-03', hours: 6 })
      await ensureSiteUpdate(db, {
        taskId: tasks.T201.id, allocationId: a201.id, workDate: '2026-11-03',
        recordedHours: 6, progressPercent: 100, actualFinishDate: '2026-11-04',
        note: 'Measured survey and service trace completed.',
        authorId: caseyId, approverId: jordanId
      })
    }
    if (dateInSnapshot(latestP2, tasks.T202.id, '2026-11-06')) {
      const a202 = await ensureAllocation(db, { workerId: workers.W002.id, taskId: tasks.T202.id, workDate: '2026-11-06', hours: 8 })
      await ensureSiteUpdate(db, {
        taskId: tasks.T202.id, allocationId: a202.id, workDate: '2026-11-06',
        recordedHours: 8, progressPercent: 60,
        note: 'Distribution board containment and lighting circuits wired.',
        authorId: caseyId, approverId: jordanId
      })
    }
    if (dateInSnapshot(latestP2, tasks.T204.id, '2026-11-05')) {
      const a204 = await ensureAllocation(db, { workerId: workers.W012.id, taskId: tasks.T204.id, workDate: '2026-11-05', hours: 6 })
      await ensureSiteUpdate(db, {
        taskId: tasks.T204.id, allocationId: a204.id, workDate: '2026-11-05',
        recordedHours: 5.5, progressPercent: 100, actualFinishDate: '2026-11-06',
        note: 'Floor track lines snapped and checked against retail layout.',
        authorId: caseyId, approverId: null // Pending approval on P002
      })
    }

    if (b3 && dateInSnapshot(latestP3, tasks.T301.id, '2026-11-23')) {
      const a301 = await ensureAllocation(db, { workerId: workers.W011.id, taskId: tasks.T301.id, workDate: '2026-11-23', hours: 8 })
      await ensureSiteUpdate(db, {
        taskId: tasks.T301.id, allocationId: a301.id, workDate: '2026-11-23',
        recordedHours: 8, progressPercent: 100, actualFinishDate: '2026-11-24',
        note: 'Topsoil stripped and foundation profiles set out.',
        authorId: elenaId, approverId: managerId
      })
    }
    if (b3 && dateInSnapshot(latestP3, tasks.T302.id, '2026-11-25')) {
      const a302 = await ensureAllocation(db, { workerId: workers.W005.id, taskId: tasks.T302.id, workDate: '2026-11-25', hours: 8 })
      const a302b = await ensureAllocation(db, { workerId: workers.W005.id, taskId: tasks.T302.id, workDate: '2026-11-26', hours: 8 })
      await ensureSiteUpdate(db, {
        taskId: tasks.T302.id, allocationId: a302.id, workDate: '2026-11-25',
        recordedHours: 8, progressPercent: 50,
        note: 'Trenches excavated and inspected by building control.',
        authorId: elenaId, approverId: managerId
      })
      await ensureSiteUpdate(db, {
        taskId: tasks.T302.id, allocationId: a302b.id, workDate: '2026-11-26',
        recordedHours: 8, progressPercent: 100, actualFinishDate: '2026-11-28',
        note: 'Ready-mix concrete poured and cured (+1 day due to overnight frost protection).',
        authorId: elenaId, approverId: managerId
      })
    }
    if (b3 && dateInSnapshot(latestP3, tasks.T303.id, '2026-12-01')) {
      // Demonstrate allocation revision history on T303 if none exists yet
      const existingHistory = await db.allocation.count({ where: { taskId: tasks.T303.id } })
      let activeT303
      if (!existingHistory) {
        const initial = await db.allocation.create({
          data: {
            workerId: workers.W006.id,
            taskId: tasks.T303.id,
            workDate: toUtcDate('2026-12-01'),
            allocatedHours: 6,
            status: 'SUPERSEDED'
          }
        })
        activeT303 = await db.allocation.create({
          data: {
            workerId: workers.W006.id,
            taskId: tasks.T303.id,
            workDate: toUtcDate('2026-12-01'),
            allocatedHours: 8,
            status: 'APPROVED',
            replacesId: initial.id,
            reason: 'Extended shift to complete wall panel bracing before crane release'
          }
        })
        await db.provenanceEvent.create({
          data: {
            entityType: 'Allocation',
            entityId: initial.id,
            action: 'REVISED',
            fromState: 'APPROVED',
            toState: 'SUPERSEDED',
            actorId: managerId,
            reason: 'Extended shift to complete wall panel bracing before crane release'
          }
        })
      } else {
        activeT303 = await ensureAllocation(db, { workerId: workers.W006.id, taskId: tasks.T303.id, workDate: '2026-12-01', hours: 8 })
      }
      await ensureAllocation(db, { workerId: workers.W009.id, taskId: tasks.T303.id, workDate: '2026-12-03', hours: 8 })
      await ensureSiteUpdate(db, {
        taskId: tasks.T303.id, allocationId: activeT303.id, workDate: '2026-12-01',
        recordedHours: 8, progressPercent: 100, actualFinishDate: '2026-12-04',
        note: 'Timber wall panels and roof trusses erected and braced.',
        authorId: elenaId, approverId: managerId
      })
    }
    if (b3 && dateInSnapshot(latestP3, tasks.T304.id, '2026-12-08')) {
      const a304 = await ensureAllocation(db, { workerId: workers.W009.id, taskId: tasks.T304.id, workDate: '2026-12-08', hours: 8 })
      await ensureAllocation(db, { workerId: workers.W005.id, taskId: tasks.T304.id, workDate: '2026-12-09', hours: 6 })
      await ensureSiteUpdate(db, {
        taskId: tasks.T304.id, allocationId: a304.id, workDate: '2026-12-08',
        recordedHours: 8, progressPercent: 70,
        note: 'Breathable membrane, battens, and main roof slates installed; guttering tomorrow.',
        authorId: elenaId, approverId: null // Pending approval on P003
      })
    }
  }, { maxWait: 20000, timeout: 120000 })

  const [projectCount, taskCount, baselineCount, workerCount, availCount, allocCount, updateCount, userCount] = await Promise.all([
    prisma.project.count(),
    prisma.task.count(),
    prisma.baseline.count(),
    prisma.worker.count(),
    prisma.workerAvailability.count(),
    prisma.allocation.count(),
    prisma.siteUpdate.count(),
    prisma.user.count()
  ])
  console.log(
    `Demo dataset ready: ${projectCount} projects, ${taskCount} activities, ${baselineCount} baselines, ` +
    `${workerCount} workers, ${availCount} availability slots, ${allocCount} allocations, ` +
    `${updateCount} site updates, ${userCount} accounts.`
  )
}

main()
  .catch(error => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
