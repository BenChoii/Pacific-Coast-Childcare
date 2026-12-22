import { internalMutation, internalQuery } from './_generated/server'
import { v } from 'convex/values'
import type { MutationCtx, QueryCtx } from './_generated/server'
import type { Id } from './_generated/dataModel'

// Database side of the photo shrink migration (see photoShrinkRun.ts). Nothing
// here is callable from the app: every function is internal, run by an operator.
export const MIN_BYTES = 1_000_000
const MAX_BYTES = 8 * 1024 * 1024

// A classroom photo file must be used by photo rows only. Anything else that
// points at it means we do not understand the file well enough to replace it.
async function usedElsewhere(ctx: QueryCtx, facilityId: Id<'facilities'>, storageId: Id<'_storage'>) {
  if (await ctx.db.query('users').withIndex('by_image', q => q.eq('imageId', storageId)).first()) return true
  if (await ctx.db.query('educators').withIndex('by_image', q => q.eq('imageId', storageId)).first()) return true
  if (await ctx.db.query('children').withIndex('by_image', q => q.eq('imageId', storageId)).first()) return true
  if (await ctx.db.query('facilities').withIndex('by_logo', q => q.eq('logoId', storageId)).first()) return true
  if (await ctx.db.query('childDocuments').withIndex('by_storage', q => q.eq('storageId', storageId)).first()) return true
  if (await ctx.db.query('bookkeepingDocs').withIndex('by_storage', q => q.eq('storageId', storageId)).first()) return true
  if (await ctx.db.query('invoiceDocuments').withIndex('by_storage', q => q.eq('storageId', storageId)).first()) return true
  const plans = await ctx.db.query('parentPlans').withIndex('by_facility', q => q.eq('facilityId', facilityId)).collect()
  if (plans.some(plan => plan.attachments?.some(file => file.storageId === storageId))) return true
  const profiles = await ctx.db.query('employeeProfiles').withIndex('by_facility', q => q.eq('facilityId', facilityId)).collect()
  return profiles.some(profile => profile.documents?.some(file => file.storageId === storageId))
}

const photosUsing = (ctx: QueryCtx, storageId: Id<'_storage'>) => ctx.db.query('photos').withIndex('by_image', q => q.eq('imageId', storageId)).collect()
const jobFor = (ctx: QueryCtx, storageId: Id<'_storage'>) => ctx.db.query('photoShrinks').withIndex('by_original', q => q.eq('originalId', storageId)).first()

async function pending(ctx: QueryCtx, facilityId: Id<'facilities'>, retryFailed: boolean) {
  // Newest first: the photos parents open most, and the easiest to check in the app.
  const uploads = await ctx.db.query('storedUploads').withIndex('by_facility', q => q.eq('facilityId', facilityId)).order('desc').collect()
  const out: { storageId: Id<'_storage'>, size: number }[] = []
  for (const upload of uploads) {
    if (upload.purpose !== 'photo' || upload.mimeType !== 'image/png' || upload.size < MIN_BYTES || upload.size > MAX_BYTES) continue
    const job = await jobFor(ctx, upload.storageId)
    if (job && !(retryFailed && job.status === 'failed')) continue
    const photos = await photosUsing(ctx, upload.storageId)
    if (photos.length && photos.every(photo => photo.facilityId === facilityId)) out.push({ storageId: upload.storageId, size: upload.size })
  }
  return out
}

export const candidates = internalQuery({
  args: { facilityId: v.id('facilities'), limit: v.number(), retryFailed: v.optional(v.boolean()) },
  handler: async (ctx, { facilityId, limit, retryFailed }) => {
    const all = await pending(ctx, facilityId, !!retryFailed)
    return { items: all.slice(0, limit), total: all.length, bytes: all.reduce((sum, item) => sum + item.size, 0) }
  },
})

// Points the photos at the smaller copy. The original stays in storage, referenced
// only by the job row, so nothing in the app can reach it and restore can undo this.
export const commit = internalMutation({
  args: { facilityId: v.id('facilities'), originalId: v.id('_storage'), replacementId: v.id('_storage'), newSize: v.number() },
  handler: async (ctx, { facilityId, originalId, replacementId, newSize }) => {
    const job = await jobFor(ctx, originalId)
    if (job && job.status !== 'failed') throw new Error('This file was already handled.')
    const uploads = await ctx.db.query('storedUploads').withIndex('by_storage', q => q.eq('storageId', originalId)).take(2)
    const upload = uploads[0]
    if (uploads.length !== 1 || upload.facilityId !== facilityId || upload.purpose !== 'photo') throw new Error('Upload record does not match.')
    const photos = await photosUsing(ctx, originalId)
    if (!photos.length || photos.some(photo => photo.facilityId !== facilityId)) throw new Error('No photo of this daycare uses the file any more.')
    if (await usedElsewhere(ctx, facilityId, originalId)) throw new Error('The file is also used outside classroom photos.')
    if (!await ctx.db.system.get(replacementId)) throw new Error('The smaller copy is missing.')
    for (const photo of photos) await ctx.db.patch(photo._id, { imageId: replacementId })
    await ctx.db.patch(upload._id, { storageId: replacementId, mimeType: 'image/jpeg', size: newSize })
    if (job) await ctx.db.delete(job._id)
    const now = Date.now()
    await ctx.db.insert('photoShrinks', { facilityId, originalId, replacementId, originalSize: upload.size, newSize, status: 'shrunk', createdAt: now, updatedAt: now })
  },
})

export const record = internalMutation({
  args: { facilityId: v.id('facilities'), originalId: v.id('_storage'), originalSize: v.number(), status: v.union(v.literal('skipped'), v.literal('failed')), note: v.string() },
  handler: async (ctx, args) => {
    const job = await jobFor(ctx, args.originalId)
    if (job && job.status !== 'failed') return
    const now = Date.now()
    if (job) await ctx.db.patch(job._id, { status: args.status, note: args.note, updatedAt: now })
    else await ctx.db.insert('photoShrinks', { ...args, createdAt: now, updatedAt: now })
  },
})

export const report = internalQuery({
  args: { facilityId: v.id('facilities') },
  handler: async (ctx, { facilityId }) => {
    const jobs = await ctx.db.query('photoShrinks').withIndex('by_facility', q => q.eq('facilityId', facilityId)).collect()
    const counts: Record<string, number> = {}
    let bytesBefore = 0, bytesAfter = 0, originalsKeptBytes = 0
    for (const job of jobs) {
      counts[job.status] = (counts[job.status] || 0) + 1
      if (job.status === 'shrunk' || job.status === 'purged') { bytesBefore += job.originalSize; bytesAfter += job.newSize || 0 }
      if (job.status === 'shrunk') originalsKeptBytes += job.originalSize
    }
    const left = await pending(ctx, facilityId, false)
    return { counts, bytesBefore, bytesAfter, originalsKeptBytes, remaining: left.length, remainingBytes: left.reduce((sum, item) => sum + item.size, 0) }
  },
})

// Undo: put the originals back and remove the smaller copies.
export const restore = internalMutation({
  args: { facilityId: v.id('facilities'), limit: v.optional(v.number()) },
  handler: async (ctx, { facilityId, limit }) => {
    const jobs = await ctx.db.query('photoShrinks').withIndex('by_facility', q => q.eq('facilityId', facilityId).eq('status', 'shrunk')).take(Math.min(100, limit ?? 50))
    let restored = 0
    for (const job of jobs) {
      const replacementId = job.replacementId!
      if (!await ctx.db.system.get(job.originalId)) continue
      for (const photo of await photosUsing(ctx, replacementId)) await ctx.db.patch(photo._id, { imageId: job.originalId })
      const upload = await ctx.db.query('storedUploads').withIndex('by_storage', q => q.eq('storageId', replacementId)).first()
      if (upload) await ctx.db.patch(upload._id, { storageId: job.originalId, mimeType: 'image/png', size: job.originalSize })
      if (await ctx.db.system.get(replacementId)) await ctx.storage.delete(replacementId)
      await ctx.db.patch(job._id, { status: 'restored', updatedAt: Date.now() })
      restored++
    }
    return { restored }
  },
})

// Permanent. Run only with the owner's OK, after checking the shrunk photos.
export const purge = internalMutation({
  args: { facilityId: v.id('facilities'), confirm: v.literal('DELETE ORIGINALS'), limit: v.optional(v.number()) },
  handler: async (ctx, { facilityId, limit }) => {
    const jobs = await ctx.db.query('photoShrinks').withIndex('by_facility', q => q.eq('facilityId', facilityId).eq('status', 'shrunk')).take(Math.min(100, limit ?? 50))
    let purged = 0
    for (const job of jobs) {
      // Keep the original if anything points at it again, or the copy has gone missing.
      if ((await photosUsing(ctx, job.originalId)).length || await usedElsewhere(ctx, facilityId, job.originalId)) continue
      if (!await ctx.db.system.get(job.replacementId!)) continue
      await removeOriginal(ctx, job.originalId)
      await ctx.db.patch(job._id, { status: 'purged', updatedAt: Date.now() })
      purged++
    }
    return { purged }
  },
})

async function removeOriginal(ctx: MutationCtx, originalId: Id<'_storage'>) {
  if (await ctx.db.system.get(originalId)) await ctx.storage.delete(originalId)
}

export async function dropKeptOriginal(ctx: MutationCtx, replacementId: Id<'_storage'>) {
  const job = await ctx.db.query('photoShrinks').withIndex('by_replacement', q => q.eq('replacementId', replacementId)).first()
  if (job?.status !== 'shrunk') return
  await removeOriginal(ctx, job.originalId)
  await ctx.db.patch(job._id, { status: 'purged', updatedAt: Date.now() })
}
