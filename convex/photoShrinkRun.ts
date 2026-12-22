'use node'
import { internalAction } from './_generated/server'
import { internal } from './_generated/api'
import { v } from 'convex/values'
import { createHash } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import { PNG } from 'pngjs'
import jpeg from 'jpeg-js'
import { openPrivateBlob, sealPrivateBytes } from './fileEncryption'

// Converts a daycare's large PNG classroom photos to JPEG, in small batches.
// Photos stay in server memory: nothing is written to disk, logged or returned.
//
//   npx convex run photoShrinkRun:run '{"facilityId":"..."}'                     dry run
//   npx convex run photoShrinkRun:run '{"facilityId":"...","dryRun":false}'      one batch
//   npx convex run photoShrink:report '{"facilityId":"..."}'                     progress
//   npx convex run photoShrink:restore '{"facilityId":"..."}'                    undo
const MAX_SIDE = 1600
const QUALITY = 82
const TIME_BUDGET_MS = 7 * 60_000
const MAX_PIXELS = 40_000_000

export function pngChunks(png: Buffer) {
  const chunks: { type: string, data: Buffer }[] = []
  for (let at = 8; at + 8 <= png.length;) {
    const length = png.readUInt32BE(at)
    const type = png.toString('latin1', at + 4, at + 8)
    chunks.push({ type, data: png.subarray(at + 8, at + 8 + length) })
    if (type === 'IEND') break
    at += length + 12
  }
  return chunks
}

// The rotation a PNG's EXIF block asks viewers to apply (1 means none).
export function pngOrientation(png: Buffer) {
  const exif = pngChunks(png).find(chunk => chunk.type === 'eXIf')?.data
  if (!exif || exif.length < 8) return 1
  const little = exif.toString('latin1', 0, 2) === 'II'
  const u16 = (at: number) => little ? exif.readUInt16LE(at) : exif.readUInt16BE(at)
  const ifd = little ? exif.readUInt32LE(4) : exif.readUInt32BE(4)
  if (ifd + 2 > exif.length) return 1
  for (let at = ifd + 2, left = u16(ifd); left > 0 && at + 12 <= exif.length; at += 12, left--) if (u16(at) === 0x0112) return u16(at + 8)
  return 1
}

// Carries the colour profile across, so wide-gamut photos keep their colours.
function withProfile(jpg: Buffer, profile: Buffer) {
  const size = 65519, parts = Math.ceil(profile.length / size)
  const segments = Array.from({ length: parts }, (_, i) => {
    const piece = profile.subarray(i * size, (i + 1) * size)
    const head = Buffer.from([0xff, 0xe2, 0, 0, ...Buffer.from('ICC_PROFILE\0', 'latin1'), i + 1, parts])
    head.writeUInt16BE(piece.length + 16, 2)
    return Buffer.concat([head, piece])
  })
  return Buffer.concat([jpg.subarray(0, 2), ...segments, jpg.subarray(2)])
}

type Pixels = { width: number, height: number, data: Uint8Array }

// Area-averaged resize over a white background, so no side is longer than maxSide.
export function resizeRgba({ width, height, data }: Pixels, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(width, height))
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale))
  const out = Buffer.alloc(w * h * 4, 255)
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * height / h), y1 = Math.max(y0 + 1, Math.floor((y + 1) * height / h))
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * width / w), x1 = Math.max(x0 + 1, Math.floor((x + 1) * width / w))
      let r = 0, g = 0, b = 0
      for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
        const i = (sy * width + sx) * 4, alpha = data[i + 3] / 255, white = 255 * (1 - alpha)
        r += data[i] * alpha + white; g += data[i + 1] * alpha + white; b += data[i + 2] * alpha + white
      }
      const n = (y1 - y0) * (x1 - x0), o = (y * w + x) * 4
      out[o] = Math.round(r / n); out[o + 1] = Math.round(g / n); out[o + 2] = Math.round(b / n)
    }
  }
  return { data: out, width: w, height: h }
}

export function toJpeg(png: Buffer, { maxSide = MAX_SIDE, quality = QUALITY } = {}) {
  if (png.length < 24 || png.readUInt32BE(16) * png.readUInt32BE(20) > MAX_PIXELS) throw new Error('PNG_TOO_LARGE')
  // The JPEG carries no EXIF, so a picture that relies on it would turn sideways.
  if (pngOrientation(png) !== 1) throw new Error('PNG_ROTATED')
  const resized = resizeRgba(PNG.sync.read(png) as Pixels, maxSide)
  let jpg: Buffer = jpeg.encode(resized, quality).data
  const icc = pngChunks(png).find(chunk => chunk.type === 'iCCP')
  if (icc) jpg = withProfile(jpg, inflateSync(icc.data.subarray(icc.data.indexOf(0) + 2)))
  return { data: jpg, width: resized.width, height: resized.height }
}

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export const run = internalAction({
  args: { facilityId: v.id('facilities'), limit: v.optional(v.number()), dryRun: v.optional(v.boolean()), retryFailed: v.optional(v.boolean()) },
  handler: async (ctx, { facilityId, limit, dryRun = true, retryFailed }): Promise<any> => {
    const size = Math.min(40, Math.max(1, Math.floor(limit ?? (dryRun ? 3 : 20))))
    const found = await ctx.runQuery(internal.photoShrink.candidates, { facilityId, limit: size, retryFailed })
    const read = async (storageId: any) => {
      const stored = await ctx.storage.get(storageId)
      if (!stored) throw new Error('MISSING')
      return Buffer.from(await (await openPrivateBlob(stored, 'image/png')).arrayBuffer())
    }
    if (dryRun) {
      // Header facts only (dimensions and which metadata blocks exist).
      const sample = []
      for (const item of found.items) {
        const png = await read(item.storageId)
        sample.push({ bytes: item.size, width: png.readUInt32BE(16), height: png.readUInt32BE(20), chunks: [...new Set(pngChunks(png).map(c => c.type))], orientation: pngOrientation(png) })
      }
      return { dryRun: true, photosToShrink: found.total, bytes: found.bytes, sample }
    }
    const started = Date.now()
    const result = { shrunk: 0, skipped: 0, failed: 0, bytesBefore: 0, bytesAfter: 0, errors: [] as string[], remaining: 0 }
    for (const item of found.items) {
      if (Date.now() - started > TIME_BUDGET_MS) break
      let replacementId: any, committed = false, stage = 'READ'
      try {
        const original = await read(item.storageId)
        stage = 'CONVERT'
        const { data } = toJpeg(original)
        if (data.length > original.length * 0.8) {
          await ctx.runMutation(internal.photoShrink.record, { facilityId, originalId: item.storageId, originalSize: item.size, status: 'skipped', note: 'NOT_MUCH_SMALLER' })
          result.skipped++
          continue
        }
        stage = 'STORE'
        replacementId = await ctx.storage.store(await sealPrivateBytes(new Uint8Array(data), 'image/jpeg'))
        stage = 'VERIFY'
        if (sha(await read(replacementId)) !== sha(data)) throw new Error('COPY_MISMATCH')
        stage = 'COMMIT'
        await ctx.runMutation(internal.photoShrink.commit, { facilityId, originalId: item.storageId, replacementId, newSize: data.length })
        committed = true
        result.shrunk++; result.bytesBefore += item.size; result.bytesAfter += data.length
      } catch {
        if (replacementId && !committed) await ctx.storage.delete(replacementId)
        await ctx.runMutation(internal.photoShrink.record, { facilityId, originalId: item.storageId, originalSize: item.size, status: 'failed', note: `${stage}_FAILED` })
        result.failed++; result.errors.push(`${stage}_FAILED`)
      }
    }
    result.remaining = (await ctx.runQuery(internal.photoShrink.candidates, { facilityId, limit: 1 })).total
    return result
  },
})
