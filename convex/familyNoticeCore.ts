import { internal } from './_generated/api'
import { childBelongsToParent } from './lib'

// Helpers other modules call to notify families. Kept free of Convex function definitions so
// they stay light to import. The functions that actually run (feed, delivery, crons) live in familyNotify.ts.

const MESSAGE_EMAIL_GAP_MS = 30 * 60_000
export const emailAddress = (value: unknown) => typeof value === 'string' && value.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)
export const testAddress = (value: string) => /@[^@]*\.invalid$/i.test(value)

// Which preference switch each kind of notice belongs to.
export const CATEGORY: Record<string, string> = {
  announcement: 'announcements', message: 'messages', calendar: 'calendar', reminder: 'calendar',
  photo: 'photos', update: 'updates', digest: 'updates', invoice: 'invoices',
}
export const wantsEmail = (user: any, kind: string) => user?.preferences?.notify?.[CATEGORY[kind] || kind] !== false

// Active parent accounts linked to the given children (all children when childIds is null).
export async function guardiansOf(ctx: any, facilityId: any, opts: { childIds?: any[] | null, room?: string | null } = {}) {
  const kids = (await ctx.db.query('children').withIndex('by_facility', (q: any) => q.eq('facilityId', facilityId)).collect())
    .filter((child: any) => !child.archivedAt && (!opts.childIds || opts.childIds.includes(child._id)) && (!opts.room || opts.room === 'All rooms' || child.room === opts.room))
  const parents = (await ctx.db.query('users').withIndex('by_facility', (q: any) => q.eq('facilityId', facilityId)).collect())
    .filter((user: any) => user.role === 'parent' && user.accessStatus !== 'suspended')
  const out = new Map<any, any[]>()
  for (const parent of parents) {
    const mine = kids.filter((child: any) => childBelongsToParent(child, parent._id))
    if (mine.length) out.set(parent._id, mine)
  }
  return { users: parents.filter((p: any) => out.has(p._id)), childrenByUser: out }
}

export type NoticeEmail = { subject: string, heading: string, lines: string[], ctaLabel: string }
export type NoticeInput = {
  facilityId: any, userIds: any[], kind: string, title: string, body: string, view: string, childId?: any,
  refKey?: string, merge?: boolean, inApp?: boolean, email?: NoticeEmail, emailGapMs?: number,
}

// Creates (or merges into) one in-app notice per parent and queues the email when allowed.
export async function notifyFamilies(ctx: any, input: NoticeInput) {
  const facility = await ctx.db.get(input.facilityId)
  if (!facility || facility.isDemo) return { notices: 0, emails: 0 }
  const now = Date.now()
  let notices = 0, emails = 0
  for (const userId of new Set(input.userIds)) {
    const user = await ctx.db.get(userId)
    if (!user || user.facilityId !== input.facilityId || user.role !== 'parent' || user.accessStatus === 'suspended') continue
    let notice: any = null
    if (input.inApp !== false) {
      const existing = input.refKey ? await ctx.db.query('familyNotices').withIndex('by_ref', (q: any) => q.eq('userId', userId).eq('refKey', input.refKey)).first() : null
      if (existing && input.merge) {
        const count = existing.count + 1
        await ctx.db.patch(existing._id, { count, title: input.title, body: input.body, updatedAt: now, readAt: undefined })
        notice = { ...existing, count }
      } else if (!existing) {
        const id = await ctx.db.insert('familyNotices', { facilityId: input.facilityId, userId, kind: input.kind, title: input.title, body: input.body, view: input.view, childId: input.childId, refKey: input.refKey, count: 1, createdAt: now, updatedAt: now })
        notice = { _id: id, count: 1 }
        notices++
      }
    }
    if (!input.email || !wantsEmail(user, input.kind) || facility.familyEmailMode === 'off' || !emailAddress(user.email) || testAddress(user.email)) continue
    if (input.emailGapMs && notice?._id) {
      const last = (await ctx.db.get(notice._id))?.emailedAt
      if (last && now - last < input.emailGapMs) continue
    }
    if (input.refKey && input.kind !== 'message') {
      const sent = await ctx.db.query('noticeEmails').withIndex('by_ref', (q: any) => q.eq('userId', userId).eq('refKey', `${input.kind}:${input.refKey}`)).first()
      if (sent) continue
    }
    const row = await ctx.db.insert('noticeEmails', { facilityId: input.facilityId, userId, kind: input.kind, refKey: input.refKey ? `${input.kind}:${input.refKey}` : undefined,
      subject: input.email.subject, heading: input.email.heading, lines: input.email.lines.slice(0, 20), ctaLabel: input.email.ctaLabel, ctaPath: input.view,
      status: 'pending', attempts: 0, createdAt: now, updatedAt: now })
    if (notice?._id) await ctx.db.patch(notice._id, { emailedAt: now })
    await ctx.scheduler.runAfter(0, internal.familyNotify.deliver, { id: row })
    emails++
  }
  return { notices, emails }
}

// ── Triggers used by the other modules ──────────────────────────────────────

export async function noticeAnnouncement(ctx: any, facilityId: any, userIds: any[], title: string, body: string) {
  return notifyFamilies(ctx, { facilityId, userIds, kind: 'announcement', title: `Announcement: ${title}`, body: body.slice(0, 200), view: 'announcements' })
}

export async function noticeMessage(ctx: any, facilityId: any, parentUserId: any, conversationId: any, senderName: string, text: string) {
  const facility = await ctx.db.get(facilityId)
  return notifyFamilies(ctx, { facilityId, userIds: [parentUserId], kind: 'message', title: `New message from ${senderName || 'your daycare'}`, body: text.slice(0, 200), view: 'messages',
    refKey: `msg:${conversationId}`, merge: true, emailGapMs: MESSAGE_EMAIL_GAP_MS,
    email: { subject: `New message from ${facility?.name || 'your daycare'}`, heading: `${senderName || 'Your daycare'} sent you a message`, lines: [text.slice(0, 400)], ctaLabel: 'Open the conversation' } })
}

export async function noticePhoto(ctx: any, facilityId: any, photo: { audience: string, childId?: any, room: string }, today: string) {
  const { users, childrenByUser } = await guardiansOf(ctx, facilityId, photo.audience === 'family' ? { childIds: [photo.childId] } : { room: photo.room })
  for (const user of users) {
    const kids = childrenByUser.get(user._id) || []
    const who = kids.length === 1 ? kids[0].first || kids[0].name : 'your class'
    await notifyFamilies(ctx, { facilityId, userIds: [user._id], kind: 'photo', title: `New photos of ${who}`, body: 'Tap to see the latest moments.', view: 'photos', refKey: `photo:${today}`, merge: true })
  }
}

export async function noticeUpdate(ctx: any, facilityId: any, child: any, update: { type: string, title: string, detail?: string, durationMinutes?: number }, today: string) {
  const { users } = await guardiansOf(ctx, facilityId, { childIds: [child._id] })
  const name = child.first || child.name
  const mins = update.durationMinutes
  const body = update.type === 'nap' ? (mins ? `${name} napped for ${mins >= 60 ? `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ''}` : `${mins} min`}.` : `A nap was logged for ${name}.`)
    : update.type === 'meal' ? `Meal logged: ${update.title}`.replace(/ · .*$/, '')
    : (update.detail || update.title).slice(0, 120)
  await notifyFamilies(ctx, { facilityId, userIds: users.map((u: any) => u._id), kind: 'update', title: `${name}’s day`, body: body.slice(0, 200), view: 'home', childId: child._id, refKey: `update:${child._id}:${today}`, merge: true })
}

// A deleted daily log must not linger in the family's notification bell.
export async function retractUpdate(ctx: any, facilityId: any, child: any, date: string) {
  const { users } = await guardiansOf(ctx, facilityId, { childIds: [child._id] })
  for (const user of users) {
    const notice = await ctx.db.query('familyNotices').withIndex('by_ref', (q: any) => q.eq('userId', user._id).eq('refKey', `update:${child._id}:${date}`)).first()
    if (!notice) continue
    if (notice.count <= 1) await ctx.db.delete(notice._id)
    else await ctx.db.patch(notice._id, { count: notice.count - 1, body: `${child.first || child.name}’s daily log was corrected.` })
  }
}

const MONTH = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })
const clock = (value?: string) => { if (!value) return ''; const [h, m] = value.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'a.m.' : 'p.m.'}` }
export function eventWhen(event: any) {
  const times = event.startTime ? ` at ${clock(event.startTime)}${event.endTime ? ` to ${clock(event.endTime)}` : ''}` : ''
  return `${MONTH(event.startDate)}${event.endDate !== event.startDate ? ` to ${MONTH(event.endDate)}` : ''}${times}`
}

export async function noticeCalendar(ctx: any, facilityId: any, event: any, headline: string, refKey: string, kind: 'calendar' | 'reminder' = 'calendar') {
  const { users } = await guardiansOf(ctx, facilityId, { room: event.room || null })
  const facility = await ctx.db.get(facilityId)
  const closure = event.kind !== 'event'
  await notifyFamilies(ctx, { facilityId, userIds: users.map((u: any) => u._id), kind, title: headline, body: eventWhen(event), view: 'calendar', refKey,
    email: { subject: `${headline}${facility?.name ? ` · ${facility.name}` : ''}`, heading: headline,
      lines: [eventWhen(event), closure ? 'The daycare is closed on this day.' : '', event.room ? `For: ${event.room}` : '', event.description || ''].filter(Boolean), ctaLabel: 'See the calendar' } })
}

// A withdrawn invoice must not stay in the bell telling the family to open it.
export async function retractInvoice(ctx: any, facilityId: any, childId: any, title: string) {
  const { users } = await guardiansOf(ctx, facilityId, { childIds: [childId] })
  for (const user of users) {
    const notices = await ctx.db.query('familyNotices').withIndex('by_user', (q: any) => q.eq('userId', user._id)).order('desc').take(100)
    const match = notices.find((n: any) => n.kind === 'invoice' && n.title === `New invoice: ${title}`)
    if (match) await ctx.db.delete(match._id)
  }
}

export async function noticeInvoice(ctx: any, facilityId: any, childId: any, title: string) {
  const { users } = await guardiansOf(ctx, facilityId, { childIds: [childId] })
  const facility = await ctx.db.get(facilityId)
  await notifyFamilies(ctx, { facilityId, userIds: users.map((u: any) => u._id), kind: 'invoice', title: `New invoice: ${title}`, body: 'Open Billing to view or download it.', view: 'billing',
    email: { subject: `New invoice from ${facility?.name || 'your daycare'}`, heading: `${title} is ready`, lines: ['Your daycare has shared a new invoice. You can view or download it in the app.'], ctaLabel: 'View the invoice' } })
}

