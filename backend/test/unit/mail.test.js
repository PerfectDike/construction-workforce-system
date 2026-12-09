const nodemailer = require('nodemailer')

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }))
const { formatMessage, isMailConfigured, sendMail } = require('../../src/services/mail')

const originalEnv = { ...process.env }
afterEach(() => {
  process.env = { ...originalEnv }
  jest.clearAllMocks()
})

test('production mail requires SMTP host and sender details', () => {
  process.env.NODE_ENV = 'production'
  delete process.env.SMTP_HOST
  delete process.env.MAIL_FROM
  expect(isMailConfigured()).toBe(false)
  process.env.SMTP_HOST = 'smtp.example.com'
  process.env.MAIL_FROM = 'no-reply@example.com'
  expect(isMailConfigured()).toBe(true)
  process.env.SMTP_USER = 'user'
  delete process.env.SMTP_PASS
  expect(isMailConfigured()).toBe(false)
})

test('production mail is handed to the configured SMTP transport', async () => {
  process.env.NODE_ENV = 'production'
  process.env.SMTP_HOST = 'smtp.example.com'
  process.env.SMTP_PORT = '465'
  process.env.SMTP_USER = 'user'
  process.env.SMTP_PASS = 'secret'
  process.env.MAIL_FROM = 'no-reply@example.com'
  const send = jest.fn().mockResolvedValue({ messageId: 'test' })
  nodemailer.createTransport.mockReturnValue({ sendMail: send })
  await sendMail({ to: 'person@example.com', kind: 'password-reset', link: 'https://app.example.com/reset' })
  expect(nodemailer.createTransport).toHaveBeenCalledWith(expect.objectContaining({
    host: 'smtp.example.com', port: 465, secure: true, auth: { user: 'user', pass: 'secret' }
  }))
  expect(send).toHaveBeenCalledWith(expect.objectContaining({
    from: 'no-reply@example.com', to: 'person@example.com', subject: expect.any(String)
  }))
})

test('mail bodies contain the required invitation and recovery details', () => {
  expect(formatMessage({ kind: 'account-invite', projectId: 'P001', to: 'person@example.com', temporaryPassword: 'temporary' }).text)
    .toContain('temporary')
  expect(formatMessage({ kind: 'password-reset', link: 'https://app.example.com/reset' }).text)
    .toContain('https://app.example.com/reset')
})
