jest.mock('../../src/db', () => ({ prisma: {
  project: { findUnique: jest.fn() }, user: { findUnique: jest.fn() }, projectMembership: { findUnique: jest.fn() }
} }))
const express = require('express')
const request = require('supertest')
const jwt = require('jsonwebtoken')
const { prisma } = require('../../src/db')
const app = express()
app.use(express.json())
app.use('/api', require('../../src/routes/ml'))
app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: { code: err.code, message: err.message } }))
const priorSecret = process.env.JWT_SECRET
beforeAll(() => { process.env.JWT_SECRET = 'ml-unit-test-secret' })
afterAll(() => { if (priorSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = priorSecret })
beforeEach(() => {
  jest.clearAllMocks()
  prisma.project.findUnique.mockResolvedValue({ id: 1 })
  prisma.user.findUnique.mockResolvedValue({ accountStatus: 'ACTIVE', role: { name: 'PROJECT_MANAGER' } })
  prisma.projectMembership.findUnique.mockResolvedValue({ roleName: 'PROJECT_MANAGER' })
})
const auth = (role = 'PROJECT_MANAGER') => `Bearer ${jwt.sign({ sub: '2', role }, process.env.JWT_SECRET)}`
const input = { mode: 'custom', originalDuration: 12, projectType: '', region: '' }

test('requires authentication for both routes', async () => {
  expect((await request(app).get('/api/ml/study-summary')).status).toBe(401)
  expect((await request(app).post('/api/projects/P001/ml/estimate').send(input)).status).toBe(401)
})

test('rejects viewer, site officer, non-members and inactive accounts', async () => {
  for (const role of ['VIEWER', 'SITE_OFFICER']) {
    prisma.user.findUnique.mockResolvedValue({ accountStatus: 'ACTIVE', role: { name: role } })
    prisma.projectMembership.findUnique.mockResolvedValue({ roleName: role })
    expect((await request(app).get('/api/ml/study-summary').set('Authorization', auth(role))).status).toBe(403)
    expect((await request(app).post('/api/projects/P001/ml/estimate').set('Authorization', auth(role)).send(input)).status).toBe(403)
  }
  prisma.user.findUnique.mockResolvedValue({ accountStatus: 'ACTIVE', role: { name: 'PROJECT_MANAGER' } })
  prisma.projectMembership.findUnique.mockResolvedValue(null)
  expect((await request(app).post('/api/projects/P001/ml/estimate').set('Authorization', auth()).send(input)).status).toBe(403)
  prisma.user.findUnique.mockResolvedValue({ accountStatus: 'DISABLED', role: { name: 'PROJECT_MANAGER' } })
  expect((await request(app).get('/api/ml/study-summary').set('Authorization', auth())).status).toBe(403)
})

test('admin and project manager can read summary and estimate by shared or numeric project ID', async () => {
  for (const role of ['ADMIN', 'PROJECT_MANAGER']) {
    prisma.user.findUnique.mockResolvedValue({ accountStatus: 'ACTIVE', role: { name: role } })
    prisma.projectMembership.findUnique.mockResolvedValue({ roleName: role })
    expect((await request(app).get('/api/ml/study-summary').set('Authorization', auth(role))).status).toBe(200)
    for (const id of ['P001', '1']) {
      const result = await request(app).post(`/api/projects/${id}/ml/estimate`).set('Authorization', auth(role)).send(input)
      expect(result.status).toBe(200)
      expect(result.body.operationalUse).toBe(false)
      expect(result.headers['cache-control']).toBe('no-store')
    }
  }
  expect(prisma.project.findUnique.mock.calls.map(([arg]) => arg.where)).toEqual([
    { sharedId: 'P001' }, { id: 1 }, { sharedId: 'P001' }, { id: 1 }
  ])
})

test('returns 404 for missing project and 422 for invalid payloads', async () => {
  for (const invalidDuration of [0, 1.5, 483]) {
    expect((await request(app).post('/api/projects/P001/ml/estimate').set('Authorization', auth()).send({ ...input, originalDuration: invalidDuration })).status).toBe(422)
  }
  prisma.project.findUnique.mockResolvedValue(null)
  expect((await request(app).post('/api/projects/P999/ml/estimate').set('Authorization', auth()).send(input)).status).toBe(404)
})
