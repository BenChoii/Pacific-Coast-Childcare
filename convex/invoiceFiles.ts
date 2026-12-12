import { query, mutation } from './_generated/server'
import { ConvexError, v } from 'convex/values'
import { getAuthUserId } from '@convex-dev/auth/server'
import { childBelongsToParent, requireAdmin, resolveFacilityId } from './lib'
import { assertOwnedUpload } from './files'
import { cleanText, validDate, localDate } from './workflowUtils'
import { recordOwnerEvent } from './notifications'
import { noticeInvoice, retractInvoice } from './familyNoticeCore'

const shape = (doc: any, child: any) => ({
  id: doc._id, childId: doc.childId, childName: child?.name || 'Child', family: child?.parent || '',
  title: doc.title, amount: doc.amount ?? null, dueDate: doc.dueDate || null, status: doc.status, paidOn: doc.paidOn || null,
  storageId: doc.storageId, fileName: doc.fileName, size: doc.size, createdAt: doc.createdAt,
})

// The director sees every PDF invoice; a parent sees only invoices for their own children.
export const list = query({
  args: {},
  handler: async ctx => {
    const fid = await resolveFacilityId(ctx), uid = await getAuthUserId(ctx)
    if (!fid || !uid) return []
    const user = await ctx.db.get(uid)
    if (!user || user.facilityId !== fid || user.accessStatus === 'suspended' || !['admin', 'parent'].includes(user.role || '')) return []
    const docs = await ctx.db.query('invoiceDocuments').withIndex('by_facility', q => q.eq('facilityId', fid)).order('desc').take(500)
    const kids = new Map((await ctx.db.query('children').withIndex('by_facility', q => q.eq('facilityId', fid)).collect()).map(child => [child._id, child]))
    return docs
      .filter(doc => user.role === 'admin' || childBelongsToParent(kids.get(doc.childId), uid))
      .map(doc => shape(doc, kids.get(doc.childId)))
  },
})

export const create = mutation({
  args: {
    childId: v.id('children'), title: v.string(), storageId: v.id('_storage'), fileName: v.string(), size: v.number(),
    amount: v.optional(v.number()), dueDate: v.optional(v.string()), status: v.optional(v.union(v.literal('unpaid'), v.literal('paid'))),
    notify: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { facilityId, userId, facility } = await requireAdmin(ctx)
    const child = await ctx.db.get(args.childId)
    if (!child || child.facilityId !== facilityId || child.archivedAt) throw new ConvexError('Choose a child who is currently enrolled.')
    await assertOwnedUpload(ctx, args.storageId, facilityId, userId, ['invoice-pdf'])
    const title = cleanText(args.title, 'Invoice name', 120, true)
    if (args.amount !== undefined && (!Number.isFinite(args.amount) || args.amount < 0 || args.amount > 1_000_000)) throw new ConvexError('Enter a valid amount, or leave it empty.')
    if (args.dueDate && !validDate(args.dueDate)) throw new ConvexError('Choose a valid due date.')
    const now = Date.now(), status = args.status || 'unpaid'
    const id = await ctx.db.insert('invoiceDocuments', {
      facilityId, childId: args.childId, title, ...(args.amount !== undefined ? { amount: Math.round(args.amount * 100) / 100 } : {}),
      ...(args.dueDate ? { dueDate: args.dueDate } : {}), status, ...(status === 'paid' ? { paidOn: localDate(now, facility) } : {}),
      storageId: args.storageId, fileName: cleanText(args.fileName, 'File name', 160, true), size: args.size, uploadedBy: userId, createdAt: now, updatedAt: now,
    })
    if (args.notify) await noticeInvoice(ctx, facilityId, args.childId, title)
    await recordOwnerEvent(ctx, { facilityId, actorId: userId, type: 'invoice.uploaded', summary: `Uploaded invoice "${title}" for ${child.name}.` })
    return { id }
  },
})

export const setStatus = mutation({
  args: { id: v.id('invoiceDocuments'), status: v.union(v.literal('unpaid'), v.literal('paid')) },
  handler: async (ctx, { id, status }) => {
    const { facilityId, facility } = await requireAdmin(ctx)
    const doc = await ctx.db.get(id)
    if (!doc || doc.facilityId !== facilityId) throw new ConvexError('Invoice not found.')
    await ctx.db.patch(id, { status, paidOn: status === 'paid' ? localDate(Date.now(), facility) : undefined, updatedAt: Date.now() })
  },
})

export const remove = mutation({
  args: { id: v.id('invoiceDocuments') },
  handler: async (ctx, { id }) => {
    const { facilityId } = await requireAdmin(ctx)
    const doc = await ctx.db.get(id)
    if (!doc || doc.facilityId !== facilityId) throw new ConvexError('Invoice not found.')
    await ctx.db.delete(id)
    await ctx.storage.delete(doc.storageId).catch(() => {})
    await retractInvoice(ctx, facilityId, doc.childId, doc.title)
  },
})
