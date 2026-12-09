const express = require('express')
const { prisma } = require('../db')
const { requireAuth } = require('../middleware/auth')
const { requireProject } = require('../middleware/project-access')
const { studySummary, estimate } = require('../services/ml-inference')
const router = express.Router()
const ALLOWED_ROLES = ['PROJECT_MANAGER']

router.use(requireAuth)
router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next() })

router.get('/ml/study-summary', async (req, res, next) => {
  try {
    const id = Number(req.actor.sub)
    if (!Number.isSafeInteger(id) || id < 1) return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Invalid account' } })
    const user = await prisma.user.findUnique({
      where: { id },
      select: { accountStatus: true, role: { select: { name: true } }, memberships: { select: { roleName: true } } }
    })
    if (!user || user.accountStatus !== 'ACTIVE') return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Account is unavailable' } })
    const hasAllowedRole = ALLOWED_ROLES.includes(user.role?.name) ||
      (user.memberships || []).some(membership => ALLOWED_ROLES.includes(membership.roleName))
    if (!hasAllowedRole) return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have permission for this resource' } })
    res.json(studySummary())
  } catch (error) { next(error) }
})

router.post('/projects/:projectId/ml/estimate', async (req, res, next) => {
  try {
    const reference = req.params.projectId
    if (/^\d+$/.test(reference) && !Number.isSafeInteger(Number(reference))) {
      return res.status(422).json({ error: { code: 'INVALID_PROJECT', message: 'Invalid project reference' } })
    }
    const project = await prisma.project.findUnique({
      where: /^\d+$/.test(reference) ? { id: Number(reference) } : { sharedId: reference }, select: { id: true }
    })
    if (!project) return res.status(404).json({ error: { code: 'PROJECT_NOT_FOUND', message: 'Project not found' } })
    await requireProject(req.actor, project.id, ALLOWED_ROLES)
    const result = estimate(req.body)
    res.json(result)
  } catch (error) {
    if (error.status === 422) return res.status(422).json({ error: { code: error.code || 'INVALID_ML_INPUT', message: error.message } })
    next(error)
  }
})

module.exports = router
