import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { queryRows } from './test-db-query.mjs'

// Actual handlers with an in-memory database that records every index read.
// Only Convex transport, auth lookup and owner notification delivery are replaced.
const modules = ['privateFiles', 'photos', 'workflowUtils']
const bundled = await build({
  stdin: { contents: modules.map(name => `export * as ${name} from './convex/${name}';`).join('\n'), resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent',
  plugins: [{ name: 'mock-convex-transport', setup(b) {
    b.onResolve({ filter: /@convex-dev\/auth\/server|\.\/_generated\/(server|api)$|\.\/notifications$/ }, args => ({ path: args.path, namespace: 'mock' }))
    b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({ contents:
      path.includes('auth/server') ? 'export async function getAuthUserId(ctx) { return ctx.uid ?? null }' :
      path.endsWith('/api') ? 'const ref = () => new Proxy({}, { get: () => ref() }); export const api = ref(); export const internal = ref();' :
      path.includes('notifications') ? 'export async function recordOwnerEvent(ctx, event) { ctx.events.push(event) }' :
      'export const query = x => x, mutation = x => x, internalQuery = x => x, internalMutation = x => x, action = x => x, internalAction = x => x, httpAction = x => x;'
    }))
  } }],
})
const api = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`)

const now = Date.now()
const today = api.workflowUtils.localDate(now)
const lastWeek = now - 7 * 86400000
const pastDay = api.workflowUtils.localDate(lastWeek)

function fixture(extra = []) {
  const rows = new Map([
    ['f', { table: 'facilities', name: 'Daycare', ownerUserId: 'owner' }],
    ['g', { table: 'facilities', name: 'Other daycare' }],
    ['owner', { table: 'users', role: 'admin', facilityId: 'f' }],
    ['staff', { table: 'users', role: 'staff', facilityId: 'f', name: 'Sam' }],
    ['parent', { table: 'users', role: 'parent', facilityId: 'f' }],
    ['otherParent', { table: 'users', role: 'parent', facilityId: 'f' }],
    ['outsider', { table: 'users', role: 'staff', facilityId: 'g' }],
    ['kid', { table: 'children', facilityId: 'f', name: 'Kid One', first: 'Kid', room: 'Cubs', parentUserId: 'parent', age: '3', allergies: [], order: 0 }],
    ['other', { table: 'children', facilityId: 'f', name: 'Other Two', first: 'Other', room: 'Owls', parentUserId: 'otherParent', age: '4', allergies: [], order: 1 }],
  ].map(([id, row]) => [id, { _id: id, _creationTime: 1, ...row }]))
  for (const [id, row] of extra) rows.set(id, { _id: id, _creationTime: now, ...row })
  let n = 0
  const ctx = { uid: 'owner', rows, reads: [], events: [], db: {
    async get(id) { return rows.get(id) ?? null },
    async patch(id, values) { Object.assign(rows.get(id), values) },
    async delete(id) { assert.ok(rows.delete(id), `delete of missing ${id}`) },
    async insert(table, values) { const _id = `new${++n}`; rows.set(_id, { _id, _creationTime: Date.now(), table, ...values }); return _id },
    query(table) {
      const inner = queryRows(() => [...rows.values()].filter(row => row.table === table))
      const read = { table, index: null, fields: [], returned: 0 }
      ctx.reads.push(read)
      const wrapper = {
        withIndex(index, callback) {
          read.index = index
          inner.withIndex(index, q => {
            const spy = new Proxy(q, { get: (target, op) => (field, value) => { read.fields.push(`${op}:${field}`); target[op](field, value); return spy } })
            callback?.(spy)
          })
          return wrapper
        },
        filter(callback) { inner.filter(callback); return wrapper },
        order(direction) { inner.order(direction); return wrapper },
        async collect() { const out = await inner.collect(); read.returned += out.length; return out },
        async take(count) { const out = await inner.take(count); read.returned += out.length; read.limit = count; return out },
        async first() { const out = await inner.first(); read.returned += out ? 1 : 0; return out },
      }
      return wrapper
    },
  }, storage: { getUrl: async id => `mock:${id}`, async delete(id) { ctx.deleted.push(id) } }, deleted: [] }
  return ctx
}
const as = (ctx, uid) => { ctx.uid = uid; ctx.reads.length = 0; return ctx }
const upload = (storageId, purpose) => [`up-${storageId}`, { table: 'storedUploads', facilityId: 'f', storageId, purpose, uploadedBy: 'staff', mimeType: 'image/jpeg', size: 10 }]
const sharing = () => fixture([upload('img', 'photo'), upload('small', 'photo-thumb')])
const post = (ctx, extra) => api.photos.add.handler(as(ctx, 'staff'), { caption: 'Paint', room: 'Cubs', imageId: 'img', thumbId: 'small', audience: 'family', ...extra })
const photoRows = ctx => [...ctx.rows.values()].filter(row => row.table === 'photos')
const download = (ctx, uid, storageId) => api.privateFiles.authorizeDownload.handler(as(ctx, uid), { storageId })

test('tagging two children makes one row each, and each family sees only its own', async () => {
  const ctx = sharing()
  await post(ctx, { childIds: ['kid', 'other', 'kid'] })
  assert.deepEqual(photoRows(ctx).map(row => [row.childId, row.childName, row.room, row.imageId, row.thumbId]), [['kid', 'Kid One', 'Cubs', 'img', 'small'], ['other', 'Other Two', 'Owls', 'img', 'small']])
  for (const [uid, childId] of [['parent', 'kid'], ['otherParent', 'other']]) {
    const seen = await api.photos.list.handler(as(ctx, uid), {})
    assert.deepEqual(seen.map(row => row.childId), [childId])
  }
  assert.equal(ctx.events.length, 1)
})

test('a child from another daycare or no child at all is refused and nothing is shared', async () => {
  const ctx = sharing()
  ctx.rows.set('far', { _id: 'far', table: 'children', facilityId: 'g', name: 'Far', room: 'Cubs', allergies: [] })
  await assert.rejects(post(ctx, { childIds: ['kid', 'far'] }))
  await assert.rejects(post(ctx, { childIds: [] }))
  assert.equal(photoRows(ctx).length, 0)
})

test('a thumbnail is served to exactly the people who may see the photo', async () => {
  const ctx = sharing()
  await post(ctx, { childIds: ['kid'] })
  for (const storageId of ['img', 'small']) {
    for (const uid of ['owner', 'staff', 'parent']) assert.ok((await download(ctx, uid, storageId)).name)
    for (const uid of ['otherParent', 'outsider']) await assert.rejects(download(ctx, uid, storageId), /not available/)
  }
})

test('the thumbnail must be a thumbnail this person uploaded', async () => {
  const ctx = sharing()
  ctx.rows.set('up-care', { _id: 'up-care', table: 'storedUploads', facilityId: 'f', storageId: 'care', purpose: 'child-document', uploadedBy: 'staff' })
  await assert.rejects(post(ctx, { childIds: ['kid'], thumbId: 'care' }))
  assert.equal(photoRows(ctx).length, 0)
})

test('removing everywhere deletes every copy and both files; removing one keeps the others', async () => {
  const ctx = sharing()
  await post(ctx, { childIds: ['kid', 'other'] })
  const ids = () => [...ctx.rows].filter(([, row]) => row.table === 'photos').map(([id]) => id)
  await api.photos.remove.handler(as(ctx, 'staff'), { id: ids()[0] })
  assert.equal(ids().length, 1); assert.deepEqual(ctx.deleted, [])
  await post(ctx, { childIds: ['kid'] })
  await api.photos.remove.handler(as(ctx, 'staff'), { id: ids()[0], everywhere: true })
  assert.equal(ids().length, 0); assert.deepEqual(ctx.deleted, ['img', 'small'])
})
