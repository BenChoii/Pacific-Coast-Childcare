import { timingSafeEqual } from 'node:crypto'
import { sendMail, verifyMail, defaultFrom, mailConfigured } from './_mail.js'

// Called only by the trusted Convex outbox; not a public mail-sending endpoint.
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const expected = process.env.MITTEN_OWNER_EVENTS_KEY || ''
  const supplied = String(req.headers.authorization || '').replace(/^Bearer /, '')
  if (!expected || Buffer.byteLength(supplied) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return res.status(401).json({ error: 'Not authorized' })
  const event = req.body || {}
  if (!event.probe && (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(event.email || '') || !/^[a-z0-9]+$/.test(event.id || '') || typeof event.summary !== 'string' || event.summary.length > 500)) return res.status(400).json({ error: 'Invalid event' })
  if (!mailConfigured()) return res.status(503).json({ error: 'Owner email delivery is not configured.', code: 'not-configured' })
  if (event.probe === true) {
    const check = await verifyMail()
    return check.ok ? res.status(200).json({ ok: true, configured: true }) : res.status(502).json({ error: 'Owner email connection failed.', code: check.code })
  }
  const result = await sendMail({
    from: `Mitten <${defaultFrom()}>`, to: event.email,
    subject: `${String(event.facility || 'Your daycare').replace(/[\r\n]/g, ' ').slice(0, 120)} · ${String(event.type || 'Activity').replace(/[\r\n_.]/g, ' ').slice(0, 70)}`,
    text: `${event.summary}\n\n${new Date(event.createdAt).toLocaleString('en-CA', { timeZone: 'America/Vancouver' })} Pacific\n\nOpen your dashboard for details: https://mitten.care/app`,
    messageId: `<owner-event-${event.id}@mitten.care>`,
  })
  return result.ok ? res.status(200).json({ ok: true }) : res.status(502).json({ error: 'Owner email delivery failed.', code: result.code })
}
