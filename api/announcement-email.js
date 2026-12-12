import { timingSafeEqual } from 'node:crypto'
import { sendMail, defaultFrom, mailConfigured, failure } from './_mail.js'
import { renderNotice } from './_notice.js'

const clean = (value, limit) => typeof value === 'string' && value.length <= limit && !/[\r\n]/.test(value)

// Private relay for director announcements. Audience and membership checks
// happen again in Convex immediately before delivery.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const expected = process.env.MITTEN_OWNER_EVENTS_KEY || ''
  const supplied = String(req.headers.authorization || '').replace(/^Bearer /, '')
  if (!expected || Buffer.byteLength(supplied) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return res.status(401).json({ error: 'Not authorized' })
  const event = req.body || {}
  if (!clean(event.email, 254) || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(event.email) || !clean(event.facility, 160) || !clean(event.title, 120) || !clean(event.author || '', 160) || typeof event.body !== 'string' || !event.body.trim() || event.body.length > 5000 || !/^[a-z0-9]+$/.test(event.id || '')) return res.status(400).json({ error: 'Invalid announcement' })
  if (/@[^@]*\.invalid$/i.test(event.email)) return res.status(400).json({ error: 'Test addresses cannot receive email' })
  if (!mailConfigured()) return res.status(503).json({ error: 'Email unavailable', code: 'not-configured' })
  const { text, html } = renderNotice({ facility: event.facility, heading: event.title, lines: event.body.trim().split(/\n+/).map(line => line.trim()).filter(Boolean).slice(0, 80).concat(event.author ? [`From ${event.author}`] : []), ctaLabel: 'See all announcements', ctaUrl: 'https://mitten.care/app?open=announcements' })
  const result = await sendMail({ from: `${event.facility} via Mitten <${defaultFrom()}>`, to: event.email, messageId: `<announcement-${event.id}@mitten.care>`, subject: `${event.facility}: ${event.title}`, text, html })
  return result.ok ? res.status(200).json({ ok: true }) : failure(res, 'The announcement email', result)
}
