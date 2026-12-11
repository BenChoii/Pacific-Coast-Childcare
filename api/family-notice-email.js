import { timingSafeEqual } from 'node:crypto'
import { sendMail, defaultFrom, mailConfigured, failure } from './_mail.js'
import { renderNotice } from './_notice.js'

const clean = (value, limit) => typeof value === 'string' && value.length <= limit && !/[\r\n]/.test(value)

// Private relay for family notification emails (messages, reminders, daily summaries, invoices).
// Convex rechecks the family, their preferences and the daycare's email setting before every send.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const expected = process.env.MITTEN_OWNER_EVENTS_KEY || ''
  const supplied = String(req.headers.authorization || '').replace(/^Bearer /, '')
  if (!expected || Buffer.byteLength(supplied) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return res.status(401).json({ error: 'Not authorized' })
  const event = req.body || {}
  const lines = Array.isArray(event.lines) ? event.lines : null
  if (!clean(event.email, 254) || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(event.email) || !clean(event.facility, 160) || !clean(event.subject, 200) || !clean(event.heading, 200) || !clean(event.ctaLabel, 80)
    || !lines || lines.length > 20 || lines.some(line => typeof line !== 'string' || line.length > 1000) || typeof event.ctaUrl !== 'string' || !/^https:\/\/mitten\.care\/app\?open=[a-z]{3,20}$/.test(event.ctaUrl) || !/^[a-z0-9]+$/.test(event.id || '')) return res.status(400).json({ error: 'Invalid notification' })
  if (/@[^@]*\.invalid$/i.test(event.email)) return res.status(400).json({ error: 'Test addresses cannot receive email' })
  if (!mailConfigured()) return res.status(503).json({ error: 'Email unavailable', code: 'not-configured' })
  const { text, html } = renderNotice(event)
  const result = await sendMail({ from: `${event.facility} via Mitten <${defaultFrom()}>`, to: event.email, messageId: `<notice-${event.id}@mitten.care>`, subject: event.subject, text, html })
  return result.ok ? res.status(200).json({ ok: true }) : failure(res, 'The notification email', result)
}
