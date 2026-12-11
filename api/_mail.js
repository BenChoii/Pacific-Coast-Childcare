import nodemailer from 'nodemailer'

// One place that sends every Mitten email. Vercel does not publish files that
// start with an underscore, so this module is never reachable as a route.
//
// Provider order: Resend when RESEND_API_KEY is set (HTTPS, no mailbox password
// to expire), otherwise the Spacemail SMTP mailbox. Failures return a short,
// non-secret `code` so the app can show what went wrong instead of a vague
// "could not be delivered".

export function mailConfigured() {
  return Boolean(process.env.RESEND_API_KEY || process.env.MITTEN_SMTP_PASSWORD)
}

export const defaultFrom = () => process.env.MITTEN_FROM || process.env.MITTEN_SMTP_USER || 'onboarding@mitten.care'

const smtpCode = error => {
  const code = String(error?.code || '')
  if (code === 'EAUTH' || error?.responseCode === 535) return 'smtp-sign-in-rejected'
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ECONNREFUSED', 'EDNS'].includes(code)) return 'smtp-unreachable'
  if (code === 'EENVELOPE' || (error?.responseCode >= 500 && error?.responseCode < 600)) return 'recipient-or-sender-rejected'
  return 'smtp-error'
}

async function sendResend({ from, to, subject, text, html, replyTo, messageId }) {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.RESEND_API_KEY}` },
    body: JSON.stringify({ from, to: [to], subject, text, ...(html ? { html } : {}), ...(replyTo ? { reply_to: replyTo } : {}), ...(messageId ? { headers: { 'X-Entity-Ref-ID': messageId.replace(/[<>]/g, '') } } : {}) }),
    signal: AbortSignal.timeout(20_000),
  })
  if (response.ok) return { ok: true }
  return { ok: false, code: `resend-${response.status}` }
}

function smtpTransport() {
  const port = Number(process.env.MITTEN_SMTP_PORT || 465)
  return nodemailer.createTransport({
    host: process.env.MITTEN_SMTP_HOST || 'mail.spacemail.com', port, secure: port === 465,
    auth: { user: process.env.MITTEN_SMTP_USER || 'onboarding@mitten.care', pass: process.env.MITTEN_SMTP_PASSWORD },
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
  })
}

// Resolves to { ok: true } or { ok: false, code }. Never throws, never logs addresses.
export async function sendMail(message) {
  try {
    if (process.env.RESEND_API_KEY) return await sendResend(message)
    if (!process.env.MITTEN_SMTP_PASSWORD) return { ok: false, code: 'not-configured' }
    await smtpTransport().sendMail(message)
    return { ok: true }
  } catch (error) {
    return { ok: false, code: process.env.RESEND_API_KEY ? 'resend-unreachable' : smtpCode(error) }
  }
}

// Connection check without sending anything (used by the owner-event probe).
export async function verifyMail() {
  try {
    if (process.env.RESEND_API_KEY) {
      const response = await fetch('https://api.resend.com/domains', { headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` }, signal: AbortSignal.timeout(15_000) })
      return response.ok ? { ok: true } : { ok: false, code: `resend-${response.status}` }
    }
    if (!process.env.MITTEN_SMTP_PASSWORD) return { ok: false, code: 'not-configured' }
    await smtpTransport().verify()
    return { ok: true }
  } catch (error) {
    return { ok: false, code: process.env.RESEND_API_KEY ? 'resend-unreachable' : smtpCode(error) }
  }
}

export const failure = (res, label, result) => result.code === 'not-configured'
  ? res.status(503).json({ error: 'Email unavailable', code: result.code })
  : res.status(502).json({ error: `${label} could not be delivered`, code: result.code })
