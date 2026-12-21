import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'

// Photo uploads were failing in production with "JavaScript execution ran out of
// memory (maximum memory usage: 64 MB)" in files:uploadFile. These tests keep the
// upload path lean and keep the browser from sending an oversized PNG. Everything
// is local: no Convex call, no real key, no customer file.
process.env.PRIVATE_FILES_KEY = Buffer.alloc(32, 9).toString('base64')
const root = fileURLToPath(new URL('../', import.meta.url))
const load = async (contents, mocks) => {
  const result = await build({ stdin: { contents, resolveDir: root, loader: 'ts' }, bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent', plugins: [{ name: 'mocks', setup(b) {
    b.onResolve({ filter: /@convex-dev\/auth\/(server|react)|\.\/_generated\/(server|api)$/ }, args => ({ path: args.path, namespace: 'mock' }))
    b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({ contents: mocks(path), loader: 'js' }))
  } }] })
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`)
}
const server = await load("export { decodeBase64, MAX_UPLOAD_BYTES } from './convex/files'; export { sealPrivateBytes, sealPrivateBlob, openPrivateBlob } from './convex/fileEncryption';", path =>
  path.includes('auth/server') ? 'export const getAuthUserId = async () => null;'
    : path.endsWith('/api') ? 'export const internal = {};'
    : 'export const action = x => x, mutation = x => x, internalQuery = x => x, internalMutation = x => x, internalAction = x => x;')
const client = await load("export { prepareImage } from './src/lib/files.js';", () => 'export const useAuthToken = () => null;')

const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer())

test('base64 decoding matches the real bytes and rejects damaged text', () => {
  const original = randomBytes(3 * 1024 * 1024 + 1)
  const decoded = server.decodeBase64(original.toString('base64'))
  assert.ok(decoded instanceof Uint8Array)
  assert.equal(Buffer.compare(Buffer.from(decoded), original), 0)
  assert.throws(() => server.decodeBase64('not base64 !!!'))
})

test('base64 decoding never builds a per-byte list (that list is what ran uploads out of memory)', () => {
  const text = randomBytes(256 * 1024).toString('base64')
  const { from: arrayFrom } = Array, { from: typedFrom } = Uint8Array
  Array.from = () => { throw new Error('decodeBase64 must not build a list of every byte') }
  Uint8Array.from = () => { throw new Error('decodeBase64 must not build a list of every byte') }
  try { assert.equal(server.decodeBase64(text).length, 256 * 1024) }
  finally { Array.from = arrayFrom; Uint8Array.from = typedFrom }
})

test('sealed bytes open back to the same file and type, and hide the plain bytes', async () => {
  const photo = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(200 * 1024)])
  const sealed = await server.sealPrivateBytes(new Uint8Array(photo), 'image/jpeg')
  const raw = Buffer.from(await bytesOf(sealed))
  assert.equal(sealed.type, 'application/octet-stream')
  assert.ok(raw.subarray(0, 17).toString() === 'MITTEN-PRIVATE-1\n')
  assert.equal(raw.indexOf(photo.subarray(0, 64)), -1, 'plain bytes must not appear in the stored object')
  const opened = await server.openPrivateBlob(sealed)
  assert.equal(opened.type, 'image/jpeg')
  assert.equal(Buffer.compare(Buffer.from(await bytesOf(opened)), photo), 0)
})

test('sealing a Blob gives the same result as sealing its bytes, and sealing twice is a no-op', async () => {
  const photo = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), randomBytes(50 * 1024)])
  const fromBlob = await server.sealPrivateBlob(new Blob([photo], { type: 'image/png' }))
  const opened = await server.openPrivateBlob(fromBlob)
  assert.equal(opened.type, 'image/png')
  assert.equal(Buffer.compare(Buffer.from(await bytesOf(opened)), photo), 0)
  const again = await server.sealPrivateBytes(await bytesOf(fromBlob), fromBlob.type)
  assert.equal(Buffer.compare(Buffer.from(await bytesOf(again)), Buffer.from(await bytesOf(fromBlob))), 0)
})

test('sealing refuses empty and oversized files', async () => {
  await assert.rejects(server.sealPrivateBytes(new Uint8Array(0), 'image/png'), /8 MiB/)
  await assert.rejects(server.sealPrivateBytes(new Uint8Array(server.MAX_UPLOAD_BYTES + 1024), 'image/png'), /8 MiB/)
})

function fakeBrowser({ canEncodeWebp }) {
  const calls = []
  const context = { drawImage: () => calls.push('draw'), fillRect: () => calls.push('fill'), set fillStyle(value) { calls.push(`fillStyle:${value}`) }, set globalCompositeOperation(value) { calls.push(`composite:${value}`) } }
  const canvas = { width: 0, height: 0, getContext: () => context, toBlob: (done, type) => { calls.push(`encode:${type}`); done({ type: type === 'image/webp' && !canEncodeWebp ? 'image/png' : type, size: 1000 }) } }
  globalThis.document = { createElement: () => canvas }
  globalThis.createImageBitmap = async () => ({ width: 4032, height: 3024, close: () => calls.push('close') })
  return { calls, canvas }
}

test('Safari (cannot encode WebP, returns a PNG) gets a JPEG with a white background', async () => {
  const { calls, canvas } = fakeBrowser({ canEncodeWebp: false })
  const blob = await client.prepareImage({ type: 'image/jpeg', size: 6 * 1024 * 1024 })
  assert.equal(blob.type, 'image/jpeg')
  assert.deepEqual([canvas.width, canvas.height], [1600, 1200], 'still resized to 1600 pixels')
  assert.deepEqual(calls.filter(call => call !== 'close'), ['draw', 'encode:image/webp', 'composite:destination-over', 'fillStyle:#fff', 'fill', 'encode:image/jpeg'])
  assert.ok(calls.includes('close'))
})

test('browsers that can encode WebP keep the smaller WebP and skip the JPEG step', async () => {
  const { calls } = fakeBrowser({ canEncodeWebp: true })
  const blob = await client.prepareImage({ type: 'image/png', size: 2 * 1024 * 1024 })
  assert.equal(blob.type, 'image/webp')
  assert.deepEqual(calls.filter(call => call !== 'close'), ['draw', 'encode:image/webp'])
})
