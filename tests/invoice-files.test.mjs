import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { queryRows } from './test-db-query.mjs'

const bundle = await build({
  stdin: { contents: "export * as invoices from './convex/invoiceFiles'; export * as files from './convex/privateFiles';", resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent',
  plugins: [{ name: 'isolated', setup(b) {
    b.onResolve({ filter: /@convex-dev\/auth\/server|\.\/_generated\/(server|api)/ }, a => ({ path: a.path, namespace: 'mock' }))
    b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({ contents:
      path.includes('auth/server') ? 'export async function getAuthUserId(ctx){return ctx.uid ?? null}' :
      path.endsWith('/api') ? "const ref=path=>new Proxy(()=>{}, {get:(_,key)=>key==='path'?path:ref(path?path+'.'+key:String(key))});export const api=ref('');export const internal=ref('');" :
      'export const query=x=>x;export const mutation=x=>x;export const internalAction=x=>x;export const internalMutation=x=>x;export const internalQuery=x=>x;export const action=x=>x;export const httpAction=x=>x;'
    }))
  }}],
})
const { invoices: api, files } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'))
let now = Date.parse('2026-12-11T18:00:00Z'); Date.now = () => now

function fixture(uid = 'owner') {
  const rows = new Map([
    ['f', { _id: 'f', table: 'facilities', name: 'Synthetic daycare', ownerUserId: 'owner', timezone: 'America/Vancouver' }],
    ['owner', { _id: 'owner', table: 'users', facilityId: 'f', role: 'admin', name: 'Director' }],
    ['staff', { _id: 'staff', table: 'users', facilityId: 'f', role: 'staff' }],
    ['pa', { _id: 'pa', table: 'users', facilityId: 'f', role: 'parent', name: 'Parent A' }],
    ['pb', { _id: 'pb', table: 'users', facilityId: 'f', role: 'parent', name: 'Parent B' }],
    ['pc', { _id: 'pc', table: 'users', facilityId: 'f', role: 'parent', name: 'Co-guardian' }],
    ['ps', { _id: 'ps', table: 'users', facilityId: 'f', role: 'parent', accessStatus: 'suspended' }],
    ['kidA', { _id: 'kidA', table: 'children', facilityId: 'f', name: 'Ava A', parent: 'Parent A', parentUserId: 'pa', guardianUserIds: ['pc'] }],
    ['kidB', { _id: 'kidB', table: 'children', facilityId: 'f', name: 'Ben B', parent: 'Parent B', parentUserId: 'pb' }],
    ['kidS', { _id: 'kidS', table: 'children', facilityId: 'f', name: 'Sam S', parentUserId: 'ps' }],
    ['gone', { _id: 'gone', table: 'children', facilityId: 'f', name: 'Old O', parentUserId: 'pa', archivedAt: 1 }],
    ['up1', { _id: 'up1', table: 'storedUploads', facilityId: 'f', uploadedBy: 'owner', purpose: 'invoice-pdf', storageId: 'st1', mimeType: 'application/pdf', size: 1000 }],
    ['up2', { _id: 'up2', table: 'storedUploads', facilityId: 'f', uploadedBy: 'owner', purpose: 'invoice-pdf', storageId: 'st2', mimeType: 'application/pdf', size: 1000 }],
    ['upx', { _id: 'upx', table: 'storedUploads', facilityId: 'f', uploadedBy: 'pa', purpose: 'child-document', storageId: 'stx', mimeType: 'application/pdf', size: 10 }],
  ])
  let seq = 0
  const stored = new Set(['st1', 'st2'])
  return { uid, rows, stored, scheduled: [], storage: { delete: async id => { stored.delete(id) } }, db: {
    get: async id => structuredClone(rows.get(id) || null),
    insert: async (table, values) => { const id = `row${++seq}`; now += 1; rows.set(id, { _id: id, _creationTime: now, table, ...structuredClone(values) }); return id },
    patch: async (id, values) => { for (const [k, v] of Object.entries(values)) { if (v === undefined) delete rows.get(id)[k]; else rows.get(id)[k] = structuredClone(v) } },
    delete: async id => { rows.delete(id) },
    query: table => queryRows(() => [...rows.values()].filter(r => r.table === table).map(r => structuredClone(r))),
  }, scheduler: { runAfter: async () => {} } }
}
const as = (c, uid) => ({ ...c, uid })
const upload = (c, extra = {}) => api.create.handler(c, { childId: 'kidA', title: 'November 2026', storageId: 'st1', fileName: 'nov.pdf', size: 1000, ...extra })

test('only the director can add, mark or remove invoices', async () => {
  const c = fixture()
  for (const uid of ['staff', 'pa']) await assert.rejects(upload(as(c, uid)), /owner\/director/)
  const { id } = await upload(c)
  for (const uid of ['staff', 'pa']) {
    await assert.rejects(api.setStatus.handler(as(c, uid), { id, status: 'paid' }), /owner\/director/)
    await assert.rejects(api.remove.handler(as(c, uid), { id }), /owner\/director/)
  }
})

test('a family only sees the invoices for their own child, co-guardians included', async () => {
  const c = fixture()
  await upload(c, { title: 'Ava Nov' })
  await upload(c, { childId: 'kidB', title: 'Ben Nov', storageId: 'st2', fileName: 'ben.pdf' })
  assert.deepEqual((await api.list.handler(c, {})).map(i => i.title).sort(), ['Ava Nov', 'Ben Nov'])
  assert.deepEqual((await api.list.handler(as(c, 'pa'), {})).map(i => i.title), ['Ava Nov'])
  assert.deepEqual((await api.list.handler(as(c, 'pc'), {})).map(i => i.title), ['Ava Nov'])
  assert.deepEqual((await api.list.handler(as(c, 'pb'), {})).map(i => i.title), ['Ben Nov'])
  for (const uid of ['ps', 'staff']) assert.deepEqual(await api.list.handler(as(c, uid), {}), [])
})

test('paid and unpaid are visible to the family and follow the director', async () => {
  const c = fixture()
  const { id } = await upload(c, { amount: 1250.5, dueDate: '2026-12-15' })
  let mine = (await api.list.handler(as(c, 'pa'), {}))[0]
  assert.equal(mine.status, 'unpaid'); assert.equal(mine.amount, 1250.5); assert.equal(mine.dueDate, '2026-12-15'); assert.equal(mine.paidOn, null)
  await api.setStatus.handler(c, { id, status: 'paid' })
  mine = (await api.list.handler(as(c, 'pa'), {}))[0]
  assert.equal(mine.status, 'paid'); assert.equal(mine.paidOn, '2026-12-11')
  await api.setStatus.handler(c, { id, status: 'unpaid' })
  assert.equal((await api.list.handler(as(c, 'pa'), {}))[0].status, 'unpaid')
})

test('the director can mark an invoice paid when uploading it', async () => {
  const c = fixture()
  await upload(c, { status: 'paid' })
  assert.equal((await api.list.handler(c, {}))[0].status, 'paid')
})

test('uploads must be PDFs the director just uploaded for invoices, for an enrolled child', async () => {
  const c = fixture()
  await assert.rejects(upload(c, { storageId: 'stx' }), /not uploaded for this account and purpose/)
  await assert.rejects(upload(c, { childId: 'gone' }), /currently enrolled/)
  await assert.rejects(upload(c, { amount: -5 }), /valid amount/)
  await assert.rejects(upload(c, { dueDate: '2026-13-45' }), /valid due date/)
  await assert.rejects(upload(c, { title: '   ' }), /required|Invoice name/i)
})

test('invoice downloads are limited to the director and the child’s guardians', async () => {
  const c = fixture(); await upload(c)
  const download = uid => files.authorizeDownload.handler(as(c, uid), { storageId: 'st1' })
  for (const uid of ['owner', 'pa', 'pc']) assert.equal((await download(uid)).mimeType, 'application/pdf')
  for (const uid of ['pb', 'staff', 'ps']) await assert.rejects(download(uid))
})

test('removing an invoice deletes the stored file', async () => {
  const c = fixture(); const { id } = await upload(c)
  await api.remove.handler(c, { id })
  assert.equal((await api.list.handler(c, {})).length, 0); assert.equal(c.stored.has('st1'), false)
})
