import { query, mutation } from './_generated/server'
import { ConvexError, v } from 'convex/values'
import type { Doc } from './_generated/dataModel'
import { resolveFacilityId, requireStaff, requireRecord } from './lib'
import { recordOwnerEvent } from './notifications'
import { noticeUpdate, retractUpdate } from './familyNoticeCore'
import { getAuthUserId } from '@convex-dev/auth/server'
import { checkedDate, localDate, displayTime, boundedLimit, cleanText, facilityChildren, visibleChildren, dateWindow } from './workflowUtils'

export const list = query({
  args: { childId: v.optional(v.id('children')), date: v.optional(v.string()), limit: v.optional(v.number()), before: v.optional(v.number()) },
  handler: async (ctx, { childId, date, limit, before }) => {
    const fid = await resolveFacilityId(ctx)
    if (!fid) return []
    const facility = await ctx.db.get(fid)
    if (date) checkedDate(date, facility)
    const uid = await getAuthUserId(ctx), user = uid ? await ctx.db.get(uid) : null
    const kids = await facilityChildren(ctx, fid)
    const allowed = visibleChildren(kids, user, uid)
    if (childId && !allowed.some(k => k._id === childId)) return []
    const ids = new Set(allowed.map(k => k._id))
    const names = new Map(allowed.filter(k => kids.filter(c => c.name === k.name).length === 1).map(k => [k.name, k._id]))
    const size = boundedLimit(limit)
    if (before !== undefined && !Number.isFinite(before)) throw new ConvexError('Invalid page cursor.')
    // Reads go through the date or child index; `before` is the cursor for older pages.
    // Legacy rows are kept readable: undated ones by local-day bounds, name-only ones if unique.
    const scoped = !!childId || user?.role === 'parent'
    const selected = childId ? allowed.filter(k => k._id === childId) : allowed
    if (scoped && !selected.length) return []
    const selectedNames = selected.flatMap(k => names.has(k.name) ? [k.name] : [])
    const ofFamily = (source: any) => scoped ? source.filter((q: any) => q.or(...selected.flatMap(k => [q.eq(q.field('childId'), k._id), ...(names.has(k.name) ? [q.eq(q.field('childName'), k.name)] : [])]))) : source
    let docs: Doc<'activities'>[] = []
    if (date) {
      const { start, end } = dateWindow(date, facility)
      const dated = ctx.db.query('activities').withIndex('by_facility_date', q => {
        const day = q.eq('facilityId', fid).eq('date', date)
        return before === undefined ? day : day.lt('_creationTime', before)
      })
      const undated = ctx.db.query('activities').withIndex('by_facility_date', q => q.eq('facilityId', fid).eq('date', undefined).gte('_creationTime', start).lt('_creationTime', Math.min(end, before ?? end)))
      docs = [...await ofFamily(dated).order('desc').take(2000), ...await ofFamily(undated).order('desc').take(2000)]
    } else if (scoped) {
      const older = (q: any) => before === undefined ? q.eq(q.field('facilityId'), fid) : q.and(q.eq(q.field('facilityId'), fid), q.lt(q.field('_creationTime'), before))
      for (const child of selected) docs.push(...await ctx.db.query('activities').withIndex('by_child_date', q => q.eq('childId', child._id)).filter(older).order('desc').take(2000))
      if (selectedNames.length) docs.push(...await ctx.db.query('activities').withIndex('by_child_date', q => q.eq('childId', undefined)).filter(q => q.and(older(q), q.or(...selectedNames.map(name => q.eq(q.field('childName'), name))))).order('desc').take(2000))
    } else {
      docs = await ctx.db.query('activities').withIndex('by_facility', q => before === undefined ? q.eq('facilityId', fid) : q.eq('facilityId', fid).lt('_creationTime', before)).order('desc').take(size)
    }
    docs.sort((a, b) => b._creationTime - a._creationTime)
    return docs.flatMap(entry => {
      const resolvedId = entry.childId || (entry.childName ? names.get(entry.childName) : undefined)
      if ((user?.role === 'parent' && (!resolvedId || !ids.has(resolvedId))) || (childId && resolvedId !== childId)) return []
      const entryDate = entry.date || localDate(entry.occurredAt || entry._creationTime, facility)
      if (date && entryDate !== date) return []
      const { _id, facilityId, createdBy, ...rest } = entry
      return [{ id: _id, ...rest, childId: resolvedId, date: entryDate, occurredAt: entry.occurredAt || entry._creationTime }]
    }).slice(0, size)
  },
})

export const add = mutation({
  args: {
    childId: v.optional(v.id('children')), type: v.string(), time: v.optional(v.string()), title: v.string(), detail: v.string(),
    amount: v.optional(v.string()), by: v.optional(v.string()), childName: v.optional(v.string()), date: v.optional(v.string()),
    durationMinutes: v.optional(v.number()), mood: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { facilityId: fid, userId, user, facility } = await requireStaff(ctx)
    if (!['meal', 'nap', 'diaper', 'activity', 'learning', 'note'].includes(args.type)) throw new ConvexError('Choose a valid daily activity type. Use the incident form for incidents.')
    const kids = await facilityChildren(ctx, fid)
    const matches = args.childId ? kids.filter(child => child._id === args.childId) : kids.filter(child => child.name === args.childName)
    if (matches.length !== 1 || matches[0].archivedAt) throw new ConvexError('Choose one active child for this update.')
    const child = matches[0]
    const occurredAt = Date.now(), date = checkedDate(args.date, facility)
    if (date > localDate(occurredAt, facility)) throw new ConvexError('Daily updates cannot be dated in the future.')
    if (date !== localDate(occurredAt, facility) && user?.role !== 'admin') throw new ConvexError('Ask the director to correct a past daily log.')
    if (args.durationMinutes !== undefined && (!Number.isFinite(args.durationMinutes) || args.durationMinutes < 0 || args.durationMinutes > 1440 || args.type !== 'nap')) throw new ConvexError('Enter nap minutes between 0 and 1,440.')
    const mood = args.mood ? cleanText(args.mood, 'Mood', 80, true) : undefined
    const id = await ctx.db.insert('activities', {
      facilityId: fid, childId: child._id, childName: child.name, type: args.type, time: args.time ? cleanText(args.time, 'Time', 40, true) : displayTime(occurredAt, facility),
      title: cleanText(args.title, 'Activity title', 300, true), detail: cleanText(args.detail, 'Activity detail', 10000, true), amount: args.amount ? cleanText(args.amount, 'Amount', 160) : undefined,
      by: user?.name || cleanText(args.by || 'Educator', 'Author', 160, true), date, occurredAt, createdBy: userId || undefined,
      durationMinutes: args.durationMinutes, mood,
    })
    if (!facility?.isDemo) await noticeUpdate(ctx, fid, child, { type: args.type, title: args.title, detail: args.detail, durationMinutes: args.durationMinutes }, date)
    await recordOwnerEvent(ctx, { facilityId: fid, actorId: userId || undefined, type: 'activity_added', summary: `An educator added a ${args.type} update for ${child.name}.` })
    return id
  },
})

// Delete a wrong daily log. Same role rules as writing one: educators for today, the director for any day.
export const remove = mutation({
  args: { id: v.id('activities') },
  handler: async (ctx, { id }) => {
    const { facilityId: fid, userId, user, facility } = await requireStaff(ctx)
    const entry = await requireRecord(ctx, id, fid)
    const date = entry.date || localDate(entry.occurredAt || entry._creationTime, facility)
    if (date !== localDate(Date.now(), facility) && user?.role !== 'admin') throw new ConvexError('Ask the director to correct a past daily log.')
    const kids = await facilityChildren(ctx, fid)
    const matches = kids.filter(child => entry.childId ? child._id === entry.childId : child.name === entry.childName)
    await ctx.db.delete(id)
    if (!facility?.isDemo && matches.length === 1) await retractUpdate(ctx, fid, matches[0], date)
    await recordOwnerEvent(ctx, { facilityId: fid, actorId: userId || undefined, type: 'activity_removed', summary: `${user?.role === 'admin' ? 'The director' : 'An educator'} removed a ${entry.type} update for ${matches.length === 1 ? matches[0].name : 'a child'}.` })
    return { ok: true }
  },
})
