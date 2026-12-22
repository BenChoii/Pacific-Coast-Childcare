'use node'
import { internalAction } from './_generated/server'
import { internal } from './_generated/api'
import { v } from 'convex/values'
import { PNG } from 'pngjs'
import jpeg from 'jpeg-js'
import { openPrivateBlob, sealPrivateBytes } from './fileEncryption'
import { pngOrientation, resizeRgba } from './photoShrinkRun'

// Makes the small grid copy for photos shared before the app made its own.
//   npx convex run photoThumbsRun:run '{"facilityId":"..."}'
const THUMB_SIDE = 480
const QUALITY = 72
const TIME_BUDGET_MS = 7 * 60_000

// JPEG EXIF rotation; 1 means the pixels are already the right way up.
export function jpegOrientation(jpg: Buffer) {
  for (let at = 2; at + 4 <= jpg.length && jpg[at] === 0xff && jpg[at + 1] !== 0xda; at += 2 + jpg.readUInt16BE(at + 2)) {
    if (jpg[at + 1] !== 0xe1 || jpg.toString('latin1', at + 4, at + 10) !== 'Exif\0\0') continue
    const tiff = jpg.subarray(at + 10, at + 2 + jpg.readUInt16BE(at + 2))
    const little = tiff.toString('latin1', 0, 2) === 'II'
    const u16 = (o: number) => little ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o)
    const ifd = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4)
    for (let entry = ifd + 2, left = u16(ifd); left > 0 && entry + 12 <= tiff.length; entry += 12, left--) if (u16(entry) === 0x0112) return u16(entry + 8)
  }
  return 1
}

// Turns the pixels the way the EXIF flag asks, since the copy carries no flag.
export function orient({ data, width: w, height: h }: { data: Buffer, width: number, height: number }, orientation: number) {
  if (orientation < 2 || orientation > 8) return { data, width: w, height: h }
  const sideways = orientation >= 5
  const width = sideways ? h : w, height = sideways ? w : h
  const out = Buffer.alloc(data.length)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [dx, dy] = orientation === 2 ? [w - 1 - x, y] : orientation === 3 ? [w - 1 - x, h - 1 - y] : orientation === 4 ? [x, h - 1 - y]
      : orientation === 5 ? [y, x] : orientation === 6 ? [h - 1 - y, x] : orientation === 7 ? [h - 1 - y, w - 1 - x] : [y, w - 1 - x]
    data.copy(out, (dy * width + dx) * 4, (y * w + x) * 4, (y * w + x) * 4 + 4)
  }
  return { data: out, width, height }
}

export function toThumbnail(source: Buffer) {
  const png = source[0] === 0x89 && source[1] === 0x50
  if (!png && !(source[0] === 0xff && source[1] === 0xd8)) throw new Error('UNSUPPORTED')
  const orientation = png ? pngOrientation(source) : jpegOrientation(source)
  const pixels = png ? PNG.sync.read(source) as { width: number, height: number, data: Buffer } : jpeg.decode(source, { useTArray: true, maxResolutionInMP: 40, maxMemoryUsageInMB: 400 })
  const small = orient(resizeRgba(pixels, THUMB_SIDE), orientation)
  return { data: jpeg.encode(small, QUALITY).data as Buffer, width: small.width, height: small.height }
}

export const run = internalAction({
  args: { facilityId: v.id('facilities'), limit: v.optional(v.number()), skip: v.optional(v.array(v.id('_storage'))) },
  handler: async (ctx, { facilityId, limit, skip }): Promise<any> => {
    const found = await ctx.runQuery(internal.photoThumbs.candidates, { facilityId, limit: Math.min(60, Math.max(1, Math.floor(limit ?? 30))), skip })
    const started = Date.now()
    const result = { made: 0, bytes: 0, failed: [] as string[], reasons: {} as Record<string, number>, remaining: 0 }
    for (const imageId of found.items) {
      if (Date.now() - started > TIME_BUDGET_MS) break
      let thumbId: any, committed = false
      try {
        const stored = await ctx.storage.get(imageId)
        if (!stored) throw new Error('MISSING')
        const { data } = toThumbnail(Buffer.from(await (await openPrivateBlob(stored, 'image/jpeg')).arrayBuffer()))
        thumbId = await ctx.storage.store(await sealPrivateBytes(new Uint8Array(data), 'image/jpeg'))
        await ctx.runMutation(internal.photoThumbs.commit, { facilityId, imageId, thumbId, size: data.length })
        committed = true
        result.made++; result.bytes += data.length
      } catch (error) {
        if (thumbId && !committed) await ctx.storage.delete(thumbId)
        result.failed.push(imageId)
        const reason = error instanceof Error ? error.message.slice(0, 80) : 'OTHER'
        result.reasons[reason] = (result.reasons[reason] || 0) + 1
      }
    }
    result.remaining = (await ctx.runQuery(internal.photoThumbs.candidates, { facilityId, limit: 1, skip: [...(skip || []), ...result.failed] as any })).total
    return result
  },
})
