const express = require('express')
const cors = require('cors')
const helmet = require('helmet')
const { rateLimit } = require('express-rate-limit')
const { login, requestRecovery, resetPassword } = require('./routes/auth')
const planning = require('./routes/planning')
const allocations = require('./routes/allocations')
const updates = require('./routes/site-updates')
const reports = require('./routes/reports')
const accounts = require('./routes/accounts')
const setup = require('./routes/setup')
const ml = require('./routes/ml')
const { isMailConfigured } = require('./services/mail')

const app = express()
app.disable('x-powered-by')
app.use(helmet({
  contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
  crossOriginResourcePolicy: { policy: 'same-site' },
  frameguard: { action: 'deny' },
  referrerPolicy: { policy: 'no-referrer' }
}))

const defaultOrigins = ['http://localhost:5173', 'http://127.0.0.1:5173']
const allowedOrigins = new Set((process.env.CORS_ORIGINS ||
  (process.env.NODE_ENV === 'production' ? '' : defaultOrigins.join(',')))
  .split(',').map(value => value.trim()).filter(Boolean))
app.use(cors({
  origin(origin, done) {
    // Server-to-server and same-origin requests have no Origin header.
    if (!origin || allowedOrigins.has(origin)) return done(null, true)
    return done(Object.assign(new Error('Origin is not allowed'), { status: 403, code: 'CORS_DENIED' }))
  },
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Authorization', 'Content-Type'],
  credentials: false,
  maxAge: 600
}))
app.use(express.json({ limit: '100kb' }))

function authLimiter(limit = Number(process.env.AUTH_RATE_LIMIT_MAX || 10)) {
  // Apply the same configurable attempt limit to login and password recovery routes.
  return rateLimit({
    windowMs: Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000),
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { code: 'TOO_MANY_ATTEMPTS', message: 'Too many attempts. Try again later.' } }
  })
}

app.get('/api/health', (_req, res) => res.json({ status: 'ok', message: 'Backend is running' }))
app.get('/api/capabilities', (_req, res) => res.json({ mailConfigured: isMailConfigured() }))
app.post('/api/auth/login', authLimiter(), login)
app.post('/api/auth/recovery/request', authLimiter(), requestRecovery)
app.post('/api/auth/recovery/reset', authLimiter(), resetPassword)
app.use('/api', planning)
app.use('/api', allocations)
app.use('/api', updates)
app.use('/api', reports)
app.use('/api', accounts)
app.use('/api', setup)
app.use('/api', ml)
app.use('/api', (_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route not found' } }))
app.use((error, _req, res, _next) => {
  if (error?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON' } })
  }
  const known = /Finish date|milestone|Circular dependency/.test(error?.message || '')
  const status = error.status ?? (known ? 422 : 500)
  const code = error.code || (known || status === 422 ? 'VALIDATION_ERROR' : status === 403 ? 'FORBIDDEN' : 'INTERNAL_ERROR')
  if (status >= 500) {
    console.error('[api-error]', error)
    const message = process.env.NODE_ENV === 'production' ? 'Internal server error' : (error?.message || 'Internal server error')
    return res.status(status).json({ error: { code, message } })
  }
  res.status(status).json({ error: { code, message: error.message, ...(error.details ? { details: error.details } : {}) } })
})
app.app = app
module.exports = app

