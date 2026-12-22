import { internalMutation, internalQuery } from './_generated/server'
import { v } from 'convex/values'

// Database side of the one-time thumbnail backfill (see photoThumbsRun.ts).
export const candidates = internalQuery({
  args: { facilityId: v.id('facilities'), limit: v.number(), skip: v.optional(v.array(v.id('_storage'))) },
  handler: async (ctx, { facilityId, limit, skip }) => {
    const rows = await ctx.db.query('photos').withIndex('by_facility', q => q.eq('facilityId', facilityId)).order('desc').collect()
    const done = new Set<string>(skip || [])
    const items = [...new Set(rows.filter(row => row.imageId && !row.thumbId && !done.has(row.imageId)).map(row => row.imageId!))]
    return { items: items.slice(0, limit), total: items.length }
  },
})

export const commit = internalMutation({
  args: { facilityId: v.id('facilities'), imageId: v.id('_storage'), thumbId: v.id('_storage'), size: v.number() },
  handler: async (ctx, { facilityId, imageId, thumbId, size }) => {
    const rows = (await ctx.db.query('photos').withIndex('by_image', q => q.eq('imageId', imageId)).collect()).filter(row => row.facilityId === facilityId && !row.thumbId)
    if (!rows.length) throw new Error('No photo still needs this thumbnail.')
    for (const row of rows) await ctx.db.patch(row._id, { thumbId })
    await ctx.db.insert('storedUploads', { facilityId, storageId: thumbId, purpose: 'photo-thumb', mimeType: 'image/jpeg', size, createdAt: Date.now() })
  },
})
