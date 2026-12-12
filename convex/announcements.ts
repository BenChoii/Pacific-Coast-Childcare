import { internalAction, internalMutation, query, mutation } from './_generated/server'
import { internal } from './_generated/api'
import { ConvexError, v } from 'convex/values'
import { getAuthUserId } from '@convex-dev/auth/server'
import { childBelongsToParent, randomToken, requireAdmin, resolveFacilityId } from './lib'
import { recordOwnerEvent } from './notifications'
import { cleanText } from './workflowUtils'
import { noticeAnnouncement, wantsEmail } from './familyNoticeCore'

const MAX_RECIPIENTS = 500
const MAX_ATTEMPTS = 3
const LEASE_MS = 120_000
const audience = v.union(v.literal('everyone'), v.literal('families'), v.literal('staff'), v.literal('selected'))
const emailAddress = (value: unknown) => typeof value === 'string' && value.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)
const testAddress = (value: string) => /@[^@]*\.invalid$/i.test(value)

// Parents need an active link to a current child; educators need an active account.
// The director sees every announcement they post.
export function audienceIncludes(user: any, announcement: any, children: any[]) {
  if (!user || user.facilityId !== announcement.facilityId || user.accessStatus === 'suspended') return false
  if (user.role === 'admin') return true
  if (user.role === 'staff') return announcement.audience === 'everyone' || announcement.audience === 'staff'
  if (user.role === 'parent') {
    if (announcement.audience === 'staff') return false
    const mine = children.filter(child => child.facilityId === announcement.facilityId && !child.archivedAt && childBelongsToParent(child, user._id))
    // One family or a few: only the guardians of the chosen children.
    if (announcement.audience === 'selected') return mine.some(child => (announcement.childIds || []).includes(child._id))
    return mine.length > 0
  }
  return false
}

export const list = query({
  args: {},
  handler: async ctx => {
    const fid = await resolveFacilityId(ctx), uid = await getAuthUserId(ctx)
    if (!fid || !uid) return { items: [], unread: 0, canPost: false }
    const user = await ctx.db.get(uid)
    const children = user?.role === 'parent' ? await ctx.db.query('children').withIndex('by_facility', q => q.eq('facilityId', fid)).collect() : []
    const rows = await ctx.db.query('announcements').withIndex('by_facility', q => q.eq('facilityId', fid)).order('desc').take(100)
    const visible = rows.filter(row => audienceIncludes(user, row, children)).slice(0, 30)
    const read = await ctx.db.query('announcementReads').withIndex('by_user', q => q.eq('userId', uid)).first()
    const seen = read?.lastSeenAt || 0
    const canPost = user?.role === 'admin'
    const kidNames = canPost ? new Map((await ctx.db.query('children').withIndex('by_facility', q => q.eq('facilityId', fid)).collect()).map(child => [child._id, child.first || child.name])) : new Map()
    // Directors see how many copies went out, failed or are still on the way.
    const delivery = new Map<string, { sent: number, failed: number, waiting: number, reason?: string }>()
    if (canPost) for (const row of visible.filter(item => item.emailed).slice(0, 10)) {
      const copies = await ctx.db.query('announcementEmails').withIndex('by_announcement', q => q.eq('announcementId', row._id)).take(MAX_RECIPIENTS)
      const tally = { sent: 0, failed: 0, waiting: 0, reason: undefined as string | undefined }
      for (const copy of copies) {
        if (copy.status === 'sent') tally.sent++
        else if (copy.status === 'failed') { tally.failed++; tally.reason ||= copy.error }
        else if (['pending', 'retrying', 'sending'].includes(copy.status)) tally.waiting++
      }
      delivery.set(row._id, tally)
    }
    return {
      canPost,
      unread: visible.filter(row => row.createdAt > seen && row.authorId !== uid).length,
      items: visible.map(row => ({ id: row._id, title: row.title, body: row.body, audience: row.audience, authorName: row.authorName, createdAt: row.createdAt, emailed: row.emailed, delivery: delivery.get(row._id) || null, ...(row.audience === 'selected' ? { childNames: canPost ? (row.childIds || []).map((id: any) => kidNames.get(id)).filter(Boolean) : undefined } : {}), isNew: row.createdAt > seen && row.authorId !== uid })),
    }
  },
})

export const post = mutation({
  args: { title: v.string(), body: v.string(), audience, email: v.boolean(), childIds: v.optional(v.array(v.id('children'))) },
  handler: async (ctx, args) => {
    const { facilityId, userId, user, facility } = await requireAdmin(ctx)
    const title = cleanText(args.title, 'Title', 120, true), body = cleanText(args.body, 'Announcement', 5000, true)
    const createdAt = Date.now()
    let childIds: any[] | undefined
    if (args.audience === 'selected') {
      childIds = [...new Set(args.childIds || [])]
      if (!childIds.length) throw new ConvexError('Choose at least one family for this announcement.')
      if (childIds.length > 100) throw new ConvexError('Choose up to 100 children, or send to all families.')
      for (const childId of childIds) {
        const child: any = await ctx.db.get(childId)
        if (!child || child.facilityId !== facilityId || child.archivedAt) throw new ConvexError('One of the chosen children is no longer enrolled. Refresh and choose again.')
      }
    }
    const id = await ctx.db.insert('announcements', { facilityId, title, body, audience: args.audience, ...(childIds ? { childIds } : {}), authorId: userId, authorName: user.name || undefined, emailed: args.email, createdAt })
    let queued = 0, recorded = 0
    if (!facility.isDemo) {
      const announcement = { facilityId, audience: args.audience, childIds }
      const members = await ctx.db.query('users').withIndex('by_facility', q => q.eq('facilityId', facilityId)).collect()
      const children = await ctx.db.query('children').withIndex('by_facility', q => q.eq('facilityId', facilityId)).collect()
      // Every family it is for gets it in their notification bell, with or without an email copy.
      await noticeAnnouncement(ctx, facilityId, members.filter(m => m.role === 'parent' && audienceIncludes(m, announcement, children)).map(m => m._id), title, body)
      if (args.email) {
      const recipients = members.filter(m => m._id !== userId && m.role !== 'admin' && audienceIncludes(m, announcement, children) && emailAddress(m.email))
      if (recipients.length > MAX_RECIPIENTS) throw new ConvexError('Too many email recipients for one announcement. Contact Mitten support.')
      const seenEmails = new Set<string>()
      for (const member of recipients) {
        const email = member.email!.trim().toLowerCase()
        if (seenEmails.has(email)) continue
        seenEmails.add(email)
        const suppressed = testAddress(email) || (member.role === 'parent' && (facility.familyEmailMode === 'off' || !wantsEmail(member, 'announcement')))
        const row = await ctx.db.insert('announcementEmails', { facilityId, announcementId: id, userId: member._id, status: suppressed ? 'recorded' : 'pending', attempts: 0, createdAt, updatedAt: createdAt })
        if (suppressed) recorded++
        else { await ctx.scheduler.runAfter(0, internal.announcements.deliver, { id: row }); queued++ }
      }
      }
    }
    await recordOwnerEvent(ctx, { facilityId, actorId: userId, type: 'announcement.posted', summary: `Posted an announcement to ${args.audience === 'everyone' ? 'everyone' : args.audience === 'families' ? 'families' : args.audience === 'selected' ? `${childIds!.length} chosen ${childIds!.length === 1 ? 'child’s family' : 'children’s families'}` : 'educators'}${args.email ? `, with ${queued} email copies` : ''}.` })
    return { id, queued, recorded }
  },
})

export const remove = mutation({
  args: { id: v.id('announcements') },
  handler: async (ctx, { id }) => {
    const { facilityId } = await requireAdmin(ctx)
    const row = await ctx.db.get(id)
    if (!row || row.facilityId !== facilityId) throw new ConvexError('Announcement not found.')
    // Unsent email copies stop at claim time because the announcement is gone.
    await ctx.db.delete(id)
  },
})

// Send the copies that failed again, for example after the email service is repaired.
export const retryFailed = mutation({
  args: { id: v.id('announcements') },
  handler: async (ctx, { id }) => {
    const { facilityId } = await requireAdmin(ctx)
    const row = await ctx.db.get(id)
    if (!row || row.facilityId !== facilityId) throw new ConvexError('Announcement not found.')
    const copies = await ctx.db.query('announcementEmails').withIndex('by_announcement', q => q.eq('announcementId', id)).take(MAX_RECIPIENTS)
    let queued = 0
    for (const copy of copies) {
      if (copy.status !== 'failed') continue
      await ctx.db.patch(copy._id, { status: 'pending', attempts: 0, error: undefined, deliveryToken: undefined, sendingAt: undefined, updatedAt: Date.now() })
      await ctx.scheduler.runAfter(0, internal.announcements.deliver, { id: copy._id }); queued++
    }
    return { queued }
  },
})

export const markSeen = mutation({
  args: {},
  handler: async ctx => {
    const fid = await resolveFacilityId(ctx), uid = await getAuthUserId(ctx)
    if (!fid || !uid) return
    const existing = await ctx.db.query('announcementReads').withIndex('by_user', q => q.eq('userId', uid)).first()
    if (existing) await ctx.db.patch(existing._id, { facilityId: fid, lastSeenAt: Date.now() })
    else await ctx.db.insert('announcementReads', { facilityId: fid, userId: uid, lastSeenAt: Date.now() })
  },
})

export const claim = internalMutation({
  args: { id: v.id('announcementEmails') },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id)
    if (!row || (!['pending', 'retrying'].includes(row.status) && !(row.status === 'sending' && (row.sendingAt || 0) < Date.now() - LEASE_MS))) return null
    if (row.attempts >= MAX_ATTEMPTS) { await ctx.db.patch(id, { status: 'failed', error: 'Delivery was interrupted repeatedly.', updatedAt: Date.now() }); return null }
    const facility = await ctx.db.get(row.facilityId), announcement = await ctx.db.get(row.announcementId), member = await ctx.db.get(row.userId)
    const children = await ctx.db.query('children').withIndex('by_facility', q => q.eq('facilityId', row.facilityId)).collect()
    // Recheck membership at delivery time: a release or deletion stops a queued email.
    if (!facility || facility.isDemo || !announcement || !audienceIncludes(member, announcement, children) || !emailAddress(member?.email) || testAddress(member!.email!) || (member!.role === 'parent' && (facility.familyEmailMode === 'off' || !wantsEmail(member, 'announcement')))) {
      await ctx.db.patch(id, { status: 'skipped', deliveryToken: undefined, sendingAt: undefined, updatedAt: Date.now() }); return null
    }
    const deliveryToken = randomToken()
    await ctx.db.patch(id, { status: 'sending', attempts: row.attempts + 1, sendingAt: Date.now(), deliveryToken, error: undefined, updatedAt: Date.now() })
    return { id, deliveryToken, email: member!.email!.trim(), facility: facility.name, title: announcement.title, body: announcement.body, author: announcement.authorName || '' }
  },
})

export const finish = internalMutation({
  args: { id: v.id('announcementEmails'), deliveryToken: v.string(), ok: v.boolean(), reason: v.optional(v.string()) },
  handler: async (ctx, { id, deliveryToken, ok, reason }) => {
    const row = await ctx.db.get(id)
    if (!row || row.status !== 'sending' || row.deliveryToken !== deliveryToken) return
    const retry = !ok && row.attempts < MAX_ATTEMPTS
    await ctx.db.patch(id, { status: ok ? 'sent' : retry ? 'retrying' : 'failed', sentAt: ok ? Date.now() : undefined,
      error: ok ? undefined : reason || 'delivery-failed', deliveryToken: undefined, sendingAt: undefined, updatedAt: Date.now() })
    if (retry) await ctx.scheduler.runAfter(row.attempts * 60_000, internal.announcements.deliver, { id })
  },
})

export const deliver = internalAction({
  args: { id: v.id('announcementEmails') },
  handler: async (ctx, { id }) => {
    const event = await ctx.runMutation(internal.announcements.claim, { id })
    if (!event) return
    let ok = false, reason = 'relay-unreachable'
    try {
      const key = process.env.MITTEN_OWNER_EVENTS_KEY
      if (!key) reason = 'relay-not-configured'
      else {
        const response = await fetch('https://mitten.care/api/announcement-email', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(event) })
        ok = response.ok
        if (!ok) reason = String((await response.json().catch(() => ({})))?.code || `relay-${response.status}`).slice(0, 60)
      }
    } catch { /* Do not log private addresses or relay payloads. */ }
    await ctx.runMutation(internal.announcements.finish, { id, deliveryToken: event.deliveryToken, ok, reason: ok ? undefined : reason })
  },
})

export const recoverInterrupted = internalMutation({
  args: {},
  handler: async ctx => {
    let recovered = 0
    for (const status of ['pending', 'retrying', 'sending']) {
      const rows = await ctx.db.query('announcementEmails').withIndex('by_status', q => q.eq('status', status)).take(100)
      for (const row of rows) {
        if ((row.sendingAt || row.updatedAt) > Date.now() - LEASE_MS) continue
        if (row.attempts >= MAX_ATTEMPTS) { await ctx.db.patch(row._id, { status: 'failed', updatedAt: Date.now(), error: 'Email delivery was interrupted.' }); continue }
        await ctx.scheduler.runAfter(0, internal.announcements.deliver, { id: row._id }); recovered++
      }
    }
    return { recovered }
  },
})
