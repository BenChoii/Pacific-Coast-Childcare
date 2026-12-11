import { internalAction, internalMutation, mutation, query } from './_generated/server'
import { internal } from './_generated/api'
import { v } from 'convex/values'
import { getAuthUserId } from '@convex-dev/auth/server'
import { randomToken, resolveFacilityId } from './lib'
import { localDate, timezone } from './workflowUtils'
import { emailAddress, testAddress, wantsEmail, guardiansOf, notifyFamilies, noticeCalendar } from './familyNoticeCore'

export * from './familyNoticeCore'

const MAX_ATTEMPTS = 3, LEASE_MS = 120_000
const SUMMARY_HOUR = 16, REMINDER_HOUR = 8

// One notification pipeline for families: an in-app notice (the bell) plus, when the parent
// wants it, an email. Photos and daily updates merge into one notice per day and are emailed
// as a single end-of-day summary, so parents are informed without being flooded.

// ── In-app feed ────────────────────────────────────────────────────────────

export const list = query({
  args: {},
  handler: async ctx => {
    const uid = await getAuthUserId(ctx), fid = await resolveFacilityId(ctx)
    if (!uid || !fid) return { items: [], unread: 0 }
    const rows = await ctx.db.query('familyNotices').withIndex('by_user', q => q.eq('userId', uid)).order('desc').take(30)
    const items = rows.filter(row => row.facilityId === fid).map(row => ({ id: row._id, kind: row.kind, title: row.title, body: row.body, view: row.view, count: row.count, updatedAt: row.updatedAt, unread: !row.readAt }))
    return { items, unread: items.filter(item => item.unread).length }
  },
})

export const markRead = mutation({
  args: { id: v.optional(v.id('familyNotices')) },
  handler: async (ctx, { id }) => {
    const uid = await getAuthUserId(ctx)
    if (!uid) return
    const rows = id ? [await ctx.db.get(id)] : await ctx.db.query('familyNotices').withIndex('by_user', q => q.eq('userId', uid)).order('desc').take(60)
    for (const row of rows) if (row && row.userId === uid && !row.readAt) await ctx.db.patch(row._id, { readAt: Date.now() })
  },
})

// ── Email delivery (same lease/retry pattern as announcement emails) ─────────

export const claim = internalMutation({
  args: { id: v.id('noticeEmails') },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id)
    if (!row || (!['pending', 'retrying'].includes(row.status) && !(row.status === 'sending' && (row.sendingAt || 0) < Date.now() - LEASE_MS))) return null
    if (row.attempts >= MAX_ATTEMPTS) { await ctx.db.patch(id, { status: 'failed', error: 'Delivery was interrupted repeatedly.', updatedAt: Date.now() }); return null }
    const user: any = await ctx.db.get(row.userId), facility = await ctx.db.get(row.facilityId)
    if (!user || !facility || facility.isDemo || facility.familyEmailMode === 'off' || user.facilityId !== row.facilityId || user.accessStatus === 'suspended' || !emailAddress(user.email) || testAddress(user.email) || !wantsEmail(user, row.kind)) {
      await ctx.db.patch(id, { status: 'skipped', deliveryToken: undefined, sendingAt: undefined, updatedAt: Date.now() }); return null
    }
    const deliveryToken = randomToken()
    await ctx.db.patch(id, { status: 'sending', attempts: row.attempts + 1, sendingAt: Date.now(), deliveryToken, error: undefined, updatedAt: Date.now() })
    return { id, deliveryToken, email: user.email.trim(), facility: facility.name, subject: row.subject, heading: row.heading, lines: row.lines, ctaLabel: row.ctaLabel, ctaUrl: `https://mitten.care/app?open=${row.ctaPath}` }
  },
})

export const finish = internalMutation({
  args: { id: v.id('noticeEmails'), deliveryToken: v.string(), ok: v.boolean(), reason: v.optional(v.string()) },
  handler: async (ctx, { id, deliveryToken, ok, reason }) => {
    const row = await ctx.db.get(id)
    if (!row || row.status !== 'sending' || row.deliveryToken !== deliveryToken) return
    const retry = !ok && row.attempts < MAX_ATTEMPTS
    await ctx.db.patch(id, { status: ok ? 'sent' : retry ? 'retrying' : 'failed', sentAt: ok ? Date.now() : undefined, error: ok ? undefined : reason || 'delivery-failed', deliveryToken: undefined, sendingAt: undefined, updatedAt: Date.now() })
    if (retry) await ctx.scheduler.runAfter(row.attempts * 60_000, internal.familyNotify.deliver, { id })
  },
})

export const deliver = internalAction({
  args: { id: v.id('noticeEmails') },
  handler: async (ctx, { id }) => {
    const event = await ctx.runMutation(internal.familyNotify.claim, { id })
    if (!event) return
    let ok = false, reason = 'relay-unreachable'
    try {
      const key = process.env.MITTEN_OWNER_EVENTS_KEY
      if (!key) reason = 'relay-not-configured'
      else {
        const response = await fetch('https://mitten.care/api/family-notice-email', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(event) })
        ok = response.ok
        if (!ok) reason = String((await response.json().catch(() => ({})))?.code || `relay-${response.status}`).slice(0, 60)
      }
    } catch { /* Never log private addresses or message text. */ }
    await ctx.runMutation(internal.familyNotify.finish, { id, deliveryToken: event.deliveryToken, ok, reason: ok ? undefined : reason })
  },
})

export const recoverInterrupted = internalMutation({
  args: {},
  handler: async ctx => {
    let recovered = 0
    for (const status of ['pending', 'retrying', 'sending']) {
      const rows = await ctx.db.query('noticeEmails').withIndex('by_status', q => q.eq('status', status)).take(100)
      for (const row of rows) {
        if ((row.sendingAt || row.updatedAt) > Date.now() - LEASE_MS) continue
        if (row.attempts >= MAX_ATTEMPTS) { await ctx.db.patch(row._id, { status: 'failed', updatedAt: Date.now(), error: 'Email delivery was interrupted.' }); continue }
        await ctx.scheduler.runAfter(0, internal.familyNotify.deliver, { id: row._id }); recovered++
      }
    }
    return { recovered }
  },
})

// ── Scheduled: event reminders (morning) and the end-of-day summary ─────────

const localHour = (at: number, facility: any) => Number(new Intl.DateTimeFormat('en-CA', { timeZone: timezone(facility), hour: 'numeric', hourCycle: 'h23' }).format(at)) % 24
export const plusDays = (date: string, days: number) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10) }
const reminderHeadline = (event: any, days: number) => `${event.title} ${days === 0 ? 'is today' : days === 1 ? 'is tomorrow' : `is in ${days} days`}`

export const sendEventReminders = internalMutation({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, { now = Date.now() }) => {
    let sent = 0
    for (const facility of await ctx.db.query('facilities').collect()) {
      if (facility.isDemo || localHour(now, facility) !== REMINDER_HOUR) continue
      const today = localDate(now, facility)
      const events = await ctx.db.query('calendarEvents').withIndex('by_facility', q => q.eq('facilityId', facility._id)).collect()
      for (const event of events) {
        for (const days of event.remindDaysBefore || []) {
          if (event.startDate !== plusDays(today, days)) continue
          await noticeCalendar(ctx, facility._id, event, reminderHeadline(event, days), `reminder:${event._id}:${days}:${event.startDate}`, 'reminder'); sent++
        }
      }
    }
    return { sent }
  },
})

const minutes = (value: number) => value >= 60 ? `${Math.floor(value / 60)} h${value % 60 ? ` ${value % 60} min` : ''}` : `${value} min`
export const sendDailySummaries = internalMutation({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, { now = Date.now() }) => {
    let queued = 0
    for (const facility of await ctx.db.query('facilities').collect()) {
      if (facility.isDemo || facility.familyEmailMode === 'off' || !facility.dailySummaryEmail || localHour(now, facility) !== SUMMARY_HOUR) continue
      const today = localDate(now, facility)
      const { users, childrenByUser } = await guardiansOf(ctx, facility._id)
      const activities = (await ctx.db.query('activities').withIndex('by_facility_date', q => q.eq('facilityId', facility._id).eq('date', today)).collect())
      const photos = (await ctx.db.query('photos').withIndex('by_facility', q => q.eq('facilityId', facility._id)).order('desc').take(300)).filter((p: any) => localDate(p.createdAt || p._creationTime, facility) === today)
      for (const user of users) {
        const lines: string[] = []
        for (const child of childrenByUser.get(user._id) || []) {
          const mine = activities.filter((a: any) => a.childId === child._id)
          const seen = photos.filter((p: any) => p.audience === 'family' ? p.childId === child._id : (!p.room || p.room === 'All rooms' || p.room === child.room))
          const meals = mine.filter((a: any) => a.type === 'meal').length
          const nap = mine.filter((a: any) => a.type === 'nap').reduce((n: number, a: any) => n + (a.durationMinutes || 0), 0)
          const notes = mine.filter((a: any) => ['note', 'learning', 'activity'].includes(a.type))
          const bits = [meals ? `${meals} meal${meals === 1 ? '' : 's'} logged` : '', nap ? `napped ${minutes(nap)}` : '', seen.length ? `${seen.length} new photo${seen.length === 1 ? '' : 's'}` : '', notes.length ? `${notes.length} update${notes.length === 1 ? '' : 's'} from the classroom` : ''].filter(Boolean)
          if (bits.length) lines.push(`${child.first || child.name}: ${bits.join(', ')}.`)
        }
        if (!lines.length) continue
        const result = await notifyFamilies(ctx, { facilityId: facility._id, userIds: [user._id], kind: 'digest', title: 'Today at the daycare', body: lines[0], view: 'home', refKey: `digest:${today}`, inApp: false,
          email: { subject: `Today at ${facility.name}`, heading: 'Here is today at the daycare', lines, ctaLabel: 'Open the day in Mitten' } })
        queued += result.emails
      }
    }
    return { queued }
  },
})
