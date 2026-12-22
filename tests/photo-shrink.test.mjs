import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { deflateSync, crc32 } from 'node:zlib'
import { createRequire } from 'node:module'

// The migration that turns old PNG classroom photos into JPEG. Made-up images only.
const root = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(root + 'package.json')
const { PNG } = require('pngjs'), jpeg = require('jpeg-js')
const bundle = await build({
  stdin: { contents: "export { toJpeg, pngChunks, pngOrientation } from './convex/photoShrinkRun'", resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent',
  banner: { js: `const require = (await import('node:module')).createRequire(${JSON.stringify(root + 'package.json')});` },
  plugins: [{ name: 'mock', setup(b) {
    b.onResolve({ filter: /\.\/_generated\/(server|api)$/ }, args => ({ path: args.path, namespace: 'mock' }))
    b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({ contents: path.endsWith('api') ? 'export const internal = {}' : 'export const internalAction = x => x', loader: 'js' }))
  } }],
})
const { toJpeg, pngChunks, pngOrientation } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`)

function png(width, height, pixel) {
  const image = new PNG({ width, height })
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) image.data.set(pixel(x, y), (y * width + x) * 4)
  return PNG.sync.write(image)
}
const at = (img, x, y) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)]
const near = (actual, expected) => actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 6, `${actual} is not ${expected}`))

test('keeps size and colours, and puts see-through areas on white', () => {
  const out = toJpeg(png(64, 48, x => x < 32 ? [200, 40, 20, 255] : [0, 0, 0, 0]))
  const img = jpeg.decode(out.data, { useTArray: true })
  assert.deepEqual([img.width, img.height], [64, 48])
  near(at(img, 8, 20), [200, 40, 20])
  near(at(img, 56, 20), [255, 255, 255])
})

test('brings an oversized picture down to 1600 on its longest side', () => {
  const out = toJpeg(png(2400, 1200, (x, y) => y < 600 ? [10, 120, 200, 255] : [240, 200, 0, 255]))
  const img = jpeg.decode(out.data, { useTArray: true })
  assert.deepEqual([img.width, img.height, out.width, out.height], [1600, 800, 1600, 800])
  near(at(img, 100, 100), [10, 120, 200])
  near(at(img, 1500, 700), [240, 200, 0])
})

test('carries the colour profile into the JPEG', () => {
  const profile = Buffer.from('made-up ICC profile '.repeat(5000))
  const source = png(32, 32, () => [90, 90, 90, 255])
  const body = Buffer.concat([Buffer.from('iCCP'), Buffer.from('p3\0\0', 'latin1'), deflateSync(profile)])
  const chunk = Buffer.alloc(body.length + 8)
  chunk.writeUInt32BE(body.length - 4, 0); body.copy(chunk, 4); chunk.writeUInt32BE(crc32(body), body.length + 4)
  const withIcc = Buffer.concat([source.subarray(0, 33), chunk, source.subarray(33)])
  assert.ok(pngChunks(withIcc).some(c => c.type === 'iCCP'))
  const { data } = toJpeg(withIcc)
  const parts = []
  for (let i = 2; data[i] === 0xff && data[i + 1] === 0xe2; i += 2 + data.readUInt16BE(i + 2)) parts.push(data.subarray(i + 18, i + 2 + data.readUInt16BE(i + 2)))
  assert.equal(parts.length, 2)
  assert.deepEqual(Buffer.concat(parts), profile)
  assert.equal(jpeg.decode(data, { useTArray: true }).width, 32)
})

test('refuses absurd dimensions before decoding anything', () => {
  const source = png(2, 2, () => [0, 0, 0, 255])
  source.writeUInt32BE(100000, 16); source.writeUInt32BE(100000, 20)
  assert.throws(() => toJpeg(source), /PNG_TOO_LARGE/)
})

test('reads the EXIF rotation and leaves rotated pictures alone', () => {
  const source = png(8, 8, () => [50, 60, 70, 255])
  const withExif = orientation => {
    const tiff = Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0])
    const body = Buffer.concat([Buffer.from('eXIf'), tiff])
    const chunk = Buffer.alloc(body.length + 8)
    chunk.writeUInt32BE(tiff.length, 0); body.copy(chunk, 4); chunk.writeUInt32BE(crc32(body), body.length + 4)
    return Buffer.concat([source.subarray(0, 33), chunk, source.subarray(33)])
  }
  assert.equal(pngOrientation(source), 1)
  assert.equal(pngOrientation(withExif(1)), 1)
  assert.equal(pngOrientation(withExif(6)), 6)
  assert.ok(toJpeg(withExif(1)).data.length > 0)
  assert.throws(() => toJpeg(withExif(6)), /PNG_ROTATED/)
})
