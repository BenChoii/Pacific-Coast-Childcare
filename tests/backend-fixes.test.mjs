import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { queryRows } from './test-db-query.mjs'

// Actual handlers with an in-memory database that records every index read.
// Only Convex transport, auth lookup and owner notification delivery are replaced.
const modules = ['privateFiles', 'children', 'activities', 'photos', 'ai', 'calendar', 'files', 'preferences', 'conversations', 'announcements', 'invoiceFiles', 'facilities', 'billing', 'workflowUtils']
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
  }, storage: { getUrl: async id => `mock:${id}` } }
  return ctx
}
const as = (ctx, uid) => { ctx.uid = uid; ctx.reads.length = 0; return ctx }
const tables = ctx => ctx.reads.map(read => read.table)
const log = (id, fields = {}) => [id, { table: 'activities', facilityId: 'f', childId: 'kid', childName: 'Kid One', type: 'note', title: id, detail: id, time: '9:00', by: 'Sam', date: today, ...fields }]
const picture = (id, fields = {}) => [id, { table: 'photos', facilityId: 'f', room: 'Cubs', audience: 'all', likes: 0, order: 1, createdAt: now, ...fields }]
const rejectsWith = (promise, pattern) => assert.rejects(promise, error => {
  assert.equal(error.name, 'ConvexError', error.message)
  assert.match(error.data, pattern)
  return true
})

test('classroom photo downloads use indexed reads and never scan document tables', async () => {
  const ctx = fixture([picture('p', { imageId: 'img' })])
  for (const uid of ['owner', 'staff', 'parent']) {
    assert.ok((await api.privateFiles.authorizeDownload.handler(as(ctx, uid), { storageId: 'img' })).name)
    for (const table of ['bookkeepingDocs', 'employeeProfiles', 'parentPlans']) assert.ok(!tables(ctx).includes(table), `${uid} read ${table}`)
    assert.equal(ctx.reads[0].table, 'photos'); assert.equal(ctx.reads[0].index, 'by_image')
  }
  for (const uid of ['otherParent', 'outsider']) await assert.rejects(api.privateFiles.authorizeDownload.handler(as(ctx, uid), { storageId: 'img' }), /not available/)
})

test('a file that is also a care document or invoice keeps the stricter rule over the photo rule', async () => {
  const ctx = fixture([
    picture('p', { imageId: 'doc-file' }), ['d', { table: 'childDocuments', facilityId: 'f', childId: 'other', storageId: 'doc-file', label: 'Consent' }],
    picture('p2', { imageId: 'invoice-file' }), ['i', { table: 'invoiceDocuments', facilityId: 'f', childId: 'other', storageId: 'invoice-file', fileName: 'i.pdf' }],
  ])
  for (const storageId of ['doc-file', 'invoice-file']) {
    await assert.rejects(api.privateFiles.authorizeDownload.handler(as(ctx, 'parent'), { storageId }), /not available/)
    await assert.rejects(api.privateFiles.authorizeDownload.handler(as(ctx, 'staff'), { storageId }), /not available/)
    assert.ok(await api.privateFiles.authorizeDownload.handler(as(ctx, 'owner'), { storageId }))
  }
})

test('the child list counts today, including older undated rows, without reading history', async () => {
  const old = [1, 2, 3].flatMap(i => [
    log(`old${i}`, { _creationTime: lastWeek, date: pastDay, type: 'meal' }),
    log(`oldUndated${i}`, { _creationTime: lastWeek, date: undefined, type: 'meal' }),
    picture(`oldPhoto${i}`, { _creationTime: lastWeek, createdAt: lastWeek, audience: 'family', childId: 'kid' }),
    picture(`oldLegacyPhoto${i}`, { _creationTime: lastWeek, createdAt: undefined, audience: 'family', childId: 'kid' }),
  ])
  const ctx = fixture([...old,
    log('meal', { type: 'meal' }), log('legacyMeal', { type: 'meal', date: undefined }), log('nap', { type: 'nap', durationMinutes: 40 }),
    picture('photo', { audience: 'family', childId: 'kid' }), picture('legacyPhoto', { createdAt: undefined, audience: 'family', childId: 'kid' }),
  ])
  const kid = (await api.children.list.handler(as(ctx, 'owner'), {})).find(row => row.id === 'kid')
  assert.deepEqual(kid.careSummary, { date: today, mealCount: 2, napMinutes: 40, photoCount: 2, mood: null })
  const returned = name => ctx.reads.filter(read => read.table === name).reduce((sum, read) => sum + read.returned, 0)
  assert.equal(returned('activities'), 3)
  assert.equal(returned('photos'), 2)
})

test('daily logs are read by date or child, with the same rows and cursor as before', async () => {
  const ctx = fixture([
    log('past', { _creationTime: lastWeek, date: pastDay }),
    log('first', { _creationTime: now - 2000 }),
    log('legacy', { _creationTime: now - 1000, date: undefined, childId: undefined }),
    log('second', { _creationTime: now }),
    log('sibling', { childId: 'other', childName: 'Other Two' }),
    log('foreign', { facilityId: 'g', childId: undefined }),
  ])
  const ids = async args => (await api.activities.list.handler(ctx, args)).map(row => row.id)
  as(ctx, 'parent')
  assert.deepEqual(await ids({ date: today }), ['second', 'legacy', 'first'])
  assert.deepEqual(ctx.reads.filter(read => read.table === 'activities').map(read => read.index), ['by_facility_date', 'by_facility_date'])
  assert.deepEqual(await ids({ date: today, before: now - 1000 }), ['first'])
  assert.deepEqual(await ids({ date: pastDay }), ['past'])
  as(ctx, 'parent')
  assert.deepEqual(await ids({ childId: 'kid' }), ['second', 'legacy', 'first', 'past'])
  assert.ok(ctx.reads.filter(read => read.table === 'activities').every(read => read.index === 'by_child_date'))
  assert.deepEqual(await ids({ childId: 'kid', before: now - 1000, limit: 1 }), ['first'])
  as(ctx, 'staff')
  assert.equal((await ids({ limit: 2 })).length, 2)
  assert.equal(ctx.reads.find(read => read.table === 'activities').limit, 2)
})

test('the photo feed reads one page and keeps its visibility rules', async () => {
  const ctx = fixture([
    ...Array.from({ length: 30 }, (_, i) => picture(`p${i}`, { _creationTime: now + i, order: i })),
    picture('owls', { room: 'Owls', order: 100 }), picture('theirFamily', { audience: 'family', childId: 'other', order: 101 }),
  ])
  const page = await api.photos.list.handler(as(ctx, 'parent'), { limit: 3 })
  assert.deepEqual(page.map(row => row.id), ['p29', 'p28', 'p27'])
  assert.equal(ctx.reads.find(read => read.table === 'photos').returned, 3)
  assert.equal(ctx.reads.filter(read => read.table === 'photoReactions').length, 3)
  assert.equal((await api.photos.list.handler(as(ctx, 'parent'), { limit: 3, date: today })).length, 3)
})

test('validation and permission messages reach the app as ConvexError data', async () => {
  const ctx = fixture()
  await rejectsWith(api.activities.add.handler(as(ctx, 'parent'), { childId: 'kid', type: 'note', title: 't', detail: 'd' }), /Educator or director/)
  await rejectsWith(api.activities.add.handler(as(ctx, 'staff'), { childId: 'kid', type: 'note', title: '', detail: 'd' }), /Activity title is required/)
  await rejectsWith(api.photos.add.handler(as(ctx, 'staff'), { caption: 'c', room: 'Cubs', audience: 'public' }), /Invalid audience/)
  await rejectsWith(api.calendar.save.handler(as(ctx, 'owner'), { title: ' ', startDate: today, endDate: today, kind: 'event', description: '' }), /Add a title/)
  await rejectsWith(api.announcements.post.handler(as(ctx, 'staff'), { title: 't', body: 'b', audience: 'everyone', email: false }), /owner\/director/)
  await rejectsWith(api.invoiceFiles.remove.handler(as(ctx, 'owner'), { id: 'missing' }), /Invoice not found/)
  await rejectsWith(api.children.assignRoom.handler(as(ctx, 'owner'), { id: 'missing', room: 'Cubs' }), /Active child not found/)
  await rejectsWith(api.billing.state.handler(as(ctx, 'staff'), {}), /Directors only/)
  await rejectsWith(api.conversations.send.handler(as(ctx, 'owner'), { conversationId: 'missing', text: 'hi' }), /Not found/)
  await rejectsWith(api.facilities.generateInvite.handler(as(ctx, 'owner'), { role: 'parent' }), /Choose the child/)
  await rejectsWith(api.preferences.setTimezone.handler(as(ctx, 'owner'), { timezone: 'Mars/Base' }), /valid timezone/)
  await rejectsWith(api.files.uploadFile.handler(as(ctx, null), { mimeType: 'image/png' }), /Sign in/)
  assert.throws(() => api.files.validateFileBytes(new Uint8Array([1]), 'image/png'), error => error.name === 'ConvexError' && /valid JPEG/.test(error.data))
})

test('educators delete today’s wrong log, the director any day, parents and other daycares never', async () => {
  const notice = (count, date = today) => ['notice', { table: 'familyNotices', userId: 'parent', refKey: `update:kid:${date}`, count, body: 'wrong words' }]
  const ctx = fixture([log('mine'), log('second'), log('old', { _creationTime: lastWeek, date: pastDay }), notice(2)])
  const remove = (uid, id) => api.activities.remove.handler(as(ctx, uid), { id })
  await rejectsWith(remove('parent', 'mine'), /Educator or director/)
  await rejectsWith(remove('outsider', 'mine'), /Not found/)
  await rejectsWith(remove('staff', 'old'), /director to correct a past daily log/)
  ctx.rows.get('staff').accessStatus = 'suspended'
  await rejectsWith(remove('staff', 'mine'), /access has ended/)
  delete ctx.rows.get('staff').accessStatus
  assert.ok(ctx.rows.has('mine') && ctx.rows.has('old'))

  assert.deepEqual(await remove('staff', 'mine'), { ok: true })
  assert.ok(!ctx.rows.has('mine'))
  assert.equal(ctx.rows.get('notice').count, 1)
  assert.doesNotMatch(ctx.rows.get('notice').body, /wrong words/)
  await remove('staff', 'second')
  assert.ok(!ctx.rows.has('notice'), 'the last notice about a deleted log leaves the family bell')
  await remove('owner', 'old')
  assert.ok(!ctx.rows.has('old'))
  assert.equal(ctx.events.filter(event => event.type === 'activity_removed').length, 3)
})

test('AI drafting falls through failing or hanging models and ends with a readable message', async t => {
  const realFetch = globalThis.fetch, realKey = process.env.OPENROUTER_API_KEY
  t.after(() => { globalThis.fetch = realFetch; if (realKey === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = realKey })
  process.env.OPENROUTER_API_KEY = 'test-key'
  const tried = []
  globalThis.fetch = async (_url, options) => {
    tried.push(JSON.parse(options.body).model)
    if (tried.length === 1) return { ok: false, json: async () => ({ error: { message: 'No endpoints found' } }) }
    if (tried.length === 2) throw new Error('network')
    return { ok: true, json: async () => ({ choices: [{ message: { content: ' A lovely day. ' } }] }) }
  }
  assert.deepEqual(await api.ai.chat([]), { configured: true, text: 'A lovely day.' })
  assert.equal(new Set(tried).size, 3)

  globalThis.fetch = async () => ({ ok: false, json: async () => ({}) })
  await rejectsWith(api.ai.chat([]), /AI helper is busy/)

  t.mock.timers.enable({ apis: ['setTimeout'] })
  let calls = 0
  globalThis.fetch = () => { calls++; return calls === 1 ? new Promise(() => {}) : Promise.resolve({ ok: true, json: async () => ({ choices: [{ message: { content: 'Second model' } }] }) }) }
  const pending = api.ai.chat([])
  await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.tick(60_000)
  assert.equal((await pending).text, 'Second model')
})
