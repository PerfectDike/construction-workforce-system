const request = require('supertest')
const { app } = require('../src/app')

test('GET /api/health reports the API is running', async () => {
  const response = await request(app).get('/api/health')
  expect(response.status).toBe(200)
  expect(response.body).toEqual({ status: 'ok', message: 'Backend is running' })
})

test('GET /api/capabilities and malformed JSON handling respond safely', async () => {
  const caps = await request(app).get('/api/capabilities')
  expect(caps.status).toBe(200)
  expect(typeof caps.body.mailConfigured).toBe('boolean')

  const badJson = await request(app)
    .post('/api/auth/login')
    .set('Content-Type', 'application/json')
    .send('{"broken')
  expect(badJson.status).toBe(400)
  expect(badJson.body.error.code).toBe('INVALID_JSON')
})

test('security headers and the CORS allowlist are enforced', async () => {
  const allowed = await request(app).get('/api/health').set('Origin', 'http://localhost:5173')
  expect(allowed.status).toBe(200)
  expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173')
  expect(allowed.headers['x-content-type-options']).toBe('nosniff')
  expect(allowed.headers['x-frame-options']).toBe('DENY')
  expect(allowed.headers['content-security-policy']).toContain("default-src 'none'")
  expect(allowed.headers['x-powered-by']).toBeUndefined()

  const otherLocalPort = await request(app).get('/api/health').set('Origin', 'http://localhost:5174')
  expect(otherLocalPort.status).toBe(200)
  expect(otherLocalPort.headers['access-control-allow-origin']).toBe('http://localhost:5174')

  const sameHost = await request(app).post('/api/auth/login')
    .set('Host', 'cws-demo.vercel.app')
    .set('Origin', 'https://cws-demo.vercel.app')
    .send({})
  expect(sameHost.status).not.toBe(403)

  const denied = await request(app).get('/api/health').set('Origin', 'https://untrusted.example')
  expect(denied.status).toBe(403)
  expect(denied.body.error.code).toBe('CORS_DENIED')
})

test('authentication attempts are rate limited', async () => {
  let response
  for (let attempt = 0; attempt < 11; attempt++) {
    response = await request(app).post('/api/auth/login')
      .send({ loginLabel: 'nobody@example.test', password: 'not-the-password' })
    if (response.status === 429) break
  }
  expect(response.status).toBe(429)
  expect(response.body.error.code).toBe('TOO_MANY_ATTEMPTS')
})
