const request = require('supertest')
const { createHash } = require('crypto')
const app = require('../../src/app')
const { prisma } = require('../../src/db')
const { createT102Allocation } = require('../helpers/t102')
const suite = process.env.RUN_DB_TESTS === '1' ? describe : describe.skip

suite('ML sandbox isolation on a fresh database', () => {
  afterAll(() => prisma.$disconnect())
  const tables = ['project', 'task', 'baseline', 'baselineTask', 'baselineDependency', 'allocation', 'siteUpdate', 'provenanceEvent', 'worker', 'workerAvailability']
  async function snapshot() {
    const rows = await Promise.all(tables.map(name => prisma[name].findMany()))
    return createHash('sha256').update(JSON.stringify(rows.map(table => table.map(row => JSON.stringify(row)).sort()))).digest('hex')
  }
  test('estimates for project roles without modifying record contents', async () => {
    const login = async email => {
      const result = await request(app).post('/api/auth/login').send({ loginLabel: email, password: 'DemoPass123!' })
      expect(result.status).toBe(200)
      return result.body.token
    }
    const manager = await login('morgan.ellis@example.test')
    const viewer = await login('robin.dale@example.test')
    const officer = await login('casey.lane@example.test')
    const outsider = await login('jordan.bell@example.test')
    const api = (method, url, token) => request(app)[method](url).set('Authorization', `Bearer ${token}`)
    const allocation = await createT102Allocation(api, manager)
    const update = await api('post', '/api/site-updates', officer).send({ allocationId: allocation.id, workDate: '2026-11-04', recordedHours: 2 })
    expect(update.status).toBe(201)
    expect((await api('post', `/api/site-updates/${update.body.id}/approve`, manager).send({})).status).toBe(200)
    const project = await prisma.project.findUniqueOrThrow({ where: { sharedId: 'P001' } })
    const before = await snapshot()
    expect((await request(app).get('/api/ml/study-summary')).status).toBe(401)
    expect((await api('post', '/api/projects/P001/ml/estimate', outsider).send({ mode: 'historical', exampleId: '1' })).status).toBe(403)
    for (const token of [viewer, officer]) {
      expect((await request(app).get('/api/ml/study-summary').set('Authorization', `Bearer ${token}`)).status).toBe(403)
      expect((await api('post', '/api/projects/P001/ml/estimate', token).send({ mode: 'custom', originalDuration: 12, projectType: '', region: '' })).status).toBe(403)
    }
    expect((await request(app).get('/api/ml/study-summary').set('Authorization', `Bearer ${manager}`)).status).toBe(200)
    for (const reference of ['P001', String(project.id)]) {
      const result = await request(app).post(`/api/projects/${reference}/ml/estimate`).set('Authorization', `Bearer ${manager}`)
        .send({ mode: 'custom', originalDuration: 12, projectType: '', region: '' })
      expect(result.status).toBe(200)
      expect(result.body.operationalUse).toBe(false)
    }
    const historical = await request(app).post('/api/projects/P001/ml/estimate').set('Authorization', `Bearer ${manager}`)
      .send({ mode: 'historical', exampleId: '1' })
    expect(historical.status).toBe(200)
    expect(await snapshot()).toBe(before)
  })
})
