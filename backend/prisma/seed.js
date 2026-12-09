require('dotenv').config()
const bcrypt = require('bcryptjs')
const { PrismaClient } = require('@prisma/client')
const { PrismaPg } = require('@prisma/adapter-pg')
const fixture = require('../../data/fictional-construction-projects.json')
const workforce = require('../../data/fictional-workers.json')

// Create the Prisma client using the configured PostgreSQL connection.
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) })
// Convert fixture date strings to UTC date values for Prisma.
const date = value => new Date(`${value}T00:00:00.000Z`)
// Map fixture role names to the role names stored in the database.
const roles = { manager: 'PROJECT_MANAGER', site_officer: 'SITE_OFFICER', viewer: 'VIEWER' }

async function main() {
  // Use one demo password for every seeded account.
  const hash = await bcrypt.hash('DemoPass123!', 10)
  // Keep all seed writes atomic; roll everything back if one operation fails.
  await prisma.$transaction(async db => {
    // Ensure all application roles exist before assigning users and memberships.
    for (const name of ['ADMIN', ...Object.values(roles)]) await db.role.upsert({ where: { name }, create: { name }, update: {} })
    // Seed projects and retain their database IDs for later task and membership links.
    const projects = {}
    for (const row of fixture.projects) projects[row.projectId] = await db.project.upsert({
      where: { sharedId: row.projectId }, create: { sharedId: row.projectId, name: row.name, description: row.description }, update: {}
    })
    // Seed fixture users with their project role and shared fixture identifier.
    const users = {}
    for (const row of fixture.users) {
      const membership = fixture.memberships.find(m => m.userId === row.userId)
      const role = await db.role.findUniqueOrThrow({ where: { name: roles[membership.role] } })
      users[row.userId] = await db.user.upsert({ where: { sharedId: row.userId },
        create: { sharedId: row.userId, loginLabel: row.email, passwordHash: hash, roleId: role.id }, update: {} })
    }
    // Create a dedicated administrator account for demo access.
    const adminRole = await db.role.findUniqueOrThrow({ where: { name: 'ADMIN' } })
    await db.user.upsert({
      where: { loginLabel: 'alex.admin@example.test' },
      create: { loginLabel: 'alex.admin@example.test', passwordHash: hash, roleId: adminRole.id },
      update: {}
    })
    // Link users to projects using their assigned fixture roles.
    for (const row of fixture.memberships) {
      const userId = users[row.userId].id, projectId = projects[row.projectId].id
      await db.projectMembership.upsert({ where: { userId_projectId: { userId, projectId } },
        create: { userId, projectId, roleName: roles[row.role] }, update: {} })
    }
    // Collect skills from both task requirements and worker profiles.
    const skills = {}
    const skillNames = new Set([...fixture.tasks.map(t => t.requiredSkill).filter(Boolean), ...workforce.workers.flatMap(w => w.skills)])
    for (const name of skillNames) skills[name] = await db.skill.upsert({ where: { name }, create: { name }, update: {} })
    // Seed each task using its project and baseline planned dates.
    const tasks = {}
    for (const row of fixture.tasks) {
      const projectId = projects[row.projectId].id
      const plan = fixture.baselineTasks.find(p => p.taskId === row.taskId)
      tasks[row.taskId] = await db.task.upsert({ where: { sharedId: row.taskId },
        create: { sharedId: row.taskId, projectId, taskCode: row.taskId, title: row.name, startDate: date(plan.plannedStart), finishDate: date(plan.plannedFinish), isMilestone: row.isMilestone }, update: {} })
      // Link a task to its required skill when one is specified.
      if (row.requiredSkill) {
        const taskId = tasks[row.taskId].id, skillId = skills[row.requiredSkill].id
        await db.taskSkill.upsert({ where: { taskId_skillId: { taskId, skillId } }, create: { taskId, skillId }, update: {} })
      }
    }
    // Recreate predecessor/successor relationships between tasks.
    for (const row of fixture.tasks) for (const predecessor of row.predecessorTaskIds) {
      const predecessorId = tasks[predecessor].id, successorId = tasks[row.taskId].id
      await db.taskDependency.upsert({ where: { predecessorId_successorId: { predecessorId, successorId } }, create: { predecessorId, successorId }, update: {} })
    }
    // Seed workers and their skill profiles.
    const workers = {}
    for (const row of workforce.workers) {
      workers[row.workerId] = await db.worker.upsert({ where: { sharedId: row.workerId },
        create: { sharedId: row.workerId, label: row.name, dailyCapacityHours: 8 }, update: {} })
      for (const name of row.skills) {
        const workerId = workers[row.workerId].id, skillId = skills[name].id
        await db.workerSkill.upsert({ where: { workerId_skillId: { workerId, skillId } }, create: { workerId, skillId }, update: {} })
      }
    }
    // Seed dated worker availability records.
    for (const row of workforce.availability) {
      const workerId = workers[row.workerId].id, workDate = date(row.date)
      await db.workerAvailability.upsert({ where: { workerId_workDate: { workerId, workDate } }, create: { workerId, workDate, availableHours: row.availableHours }, update: {} })
    }
  }, { maxWait: 20000, timeout: 60000 })
  // Report the public fixture IDs alongside the generated database IDs.
  for (const model of ['project', 'task', 'worker']) {
    const rows = await prisma[model].findMany({ where: { sharedId: { not: null } }, select: { id: true, sharedId: true }, orderBy: { sharedId: 'asc' } })
    console.log(`${model}s (${rows.length}): ${rows.map(r => `${r.sharedId}=${r.id}`).join(', ')}`)
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => prisma.$disconnect())
