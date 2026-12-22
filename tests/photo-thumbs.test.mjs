import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

// Thumbnails for older camera photos, which record their rotation in EXIF. Made-up images only.
const root = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(root + 'package.json')
const jpeg = require('jpeg-js')
const bundle = await build({
  stdin: { contents: "export { toThumbnail, orient, jpegOrientation } from './convex/photoThumbsRun'", resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent',
  banner: { js: `const require = (await import('node:module')).createRequire(${JSON.stringify(root + 'package.json')});` },
  plugins: [{ name: 'mock', setup(b) {
    b.onResolve({ filter: /\.\/_generated\/(server|api)$/ }, args => ({ path: args.path, namespace: 'mock' }))
    b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({ contents: path.endsWith('api') ? 'export const internal = {}' : 'export const internalAction = x => x', loader: 'js' }))
  } }],
})
const { toThumbnail, orient, jpegOrientation } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`)

test('every EXIF rotation moves the corner where a viewer would put it', () => {
  // A 3x2 picture whose first pixel is marked; where should that mark end up?
  const source = { width: 3, height: 2, data: Buffer.alloc(24) }; source.data[0] = 255
  const expected = { 1: [3, 2, 0, 0], 2: [3, 2, 2, 0], 3: [3, 2, 2, 1], 4: [3, 2, 0, 1], 5: [2, 3, 0, 0], 6: [2, 3, 1, 0], 7: [2, 3, 1, 2], 8: [2, 3, 0, 2] }
  for (const [orientation, [width, height, x, y]] of Object.entries(expected)) {
    const out = orient(source, Number(orientation))
    assert.deepEqual([out.width, out.height], [width, height], orientation)
    assert.equal(out.data[(y * width + x) * 4], 255, `orientation ${orientation}`)
  }
})

test('a sideways camera photo gets an upright thumbnail', () => {
  const width = 960, height = 640, data = Buffer.alloc(width * height * 4, 255)
  for (let y = 0; y < height; y++) for (let x = 0; x < width / 2; x++) data.set([200, 30, 30, 255], (y * width + x) * 4) // left half red
  const plain = jpeg.encode({ data, width, height }, 90).data
  const exif = Buffer.from([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0])
  const sideways = Buffer.concat([plain.subarray(0, 2), exif, plain.subarray(2)])
  assert.equal(jpegOrientation(sideways), 6)
  const out = toThumbnail(sideways), img = jpeg.decode(out.data, { useTArray: true })
  assert.deepEqual([img.width, img.height], [320, 480])
  const at = (x, y) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)]
  assert.ok(at(160, 60)[1] < 100, 'the red half is now on top')
  assert.ok(at(160, 420)[1] > 200, 'and the white half below')
})
