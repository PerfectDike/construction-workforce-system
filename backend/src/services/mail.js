const nodemailer = require('nodemailer')
const { captureMail } = require('./test-mail')

function smtpSettings() {
  const port = Number(process.env.SMTP_PORT || 587)
  return {
    host: process.env.SMTP_HOST,
    port,
    secure: process.env.SMTP_SECURE === 'true' || port === 465,
    auth: process.env.SMTP_USER && process.env.SMTP_PASS
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      : undefined
  }
}

function isMailConfigured() {
  if (process.env.NODE_ENV !== 'production') return true
  const settings = smtpSettings()
  return Boolean(settings.host && process.env.MAIL_FROM &&
    ((!process.env.SMTP_USER && !process.env.SMTP_PASS) || settings.auth))
}

function formatMessage(message) {
  if (message.kind === 'account-invite') {
    return {
      subject: 'Your Construction Workforce System account',
      text: `Your account has been created for project ${message.projectId}.\n\nSign in with ${message.to} and this temporary password:\n${message.temporaryPassword}\n\nChange the password after signing in.`
    }
  }
  if (message.kind === 'password-reset') {
    return {
      subject: 'Reset your Construction Workforce System password',
      text: `Use this link to reset your password. It expires in 30 minutes and can only be used once:\n${message.link}\n\nIf you did not request this, ignore this email.`
    }
  }
  return {
    subject: 'Your Construction Workforce System password was changed',
    text: 'Your password was changed. If you did not make this change, contact an administrator immediately.'
  }
}

async function sendMail(message) {
  // Development mail remains inspectable as local JSON so the demo and tests need no external service.
  if (process.env.NODE_ENV !== 'production') return captureMail(message)
  if (!isMailConfigured()) {
    throw Object.assign(new Error('Email delivery is not configured'), {
      status: 503,
      code: 'MAIL_NOT_CONFIGURED'
    })
  }
  const content = formatMessage(message)
  const transport = nodemailer.createTransport(smtpSettings())
  await transport.sendMail({ from: process.env.MAIL_FROM, to: message.to, ...content })
}

module.exports = { formatMessage, isMailConfigured, sendMail, smtpSettings }
