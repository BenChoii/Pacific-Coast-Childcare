import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { queryRows } from './test-db-query.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const bundle = await build({
  stdin: { contents: "export * as notify from './convex/familyNotify'; export { renderNotice } from './api/_notice.js'; export {default as relay} from './api/family-notice-email.js';", resolveDir: root, loader: 'ts' },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent',
  plugins: [{ name: 'isolated', setup(b) {
    b.onResolve({ filter: /@convex-dev\/auth\/server|\.\/_generated\/(server|api)|^nodemailer$/ }, a => ({ path: a.path, namespace: 'mock' }))
    b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({ contents:
      path === 'nodemailer' ? 'export default {createTransport:o=>globalThis.__mail(o)};' :
      path.includes('auth/server') ? 'export async function getAuthUserId(ctx){return ctx.uid ?? null}' :
      path.endsWith('/api') ? "const ref=path=>new Proxy(()=>{}, {get:(_,key)=>key==='path'?path:ref(path?path+'.'+key:String(key))});export const api=ref('');export const internal=ref('');" :
      'export const query=x=>x;export const mutation=x=>x;export const internalAction=x=>x;export const internalMutation=x=>x;export const internalQuery=x=>x;'
    }))
  }}],
})
const { notify, renderNotice, relay } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'))
const T = iso => Date.parse(iso)
let now = T('2026-12-11T17:00:00Z'); Date.now = () => now   // 9:00 a.m. in Vancouver

function fixture() {
  now = T('2026-12-11T17:00:00Z')
  const rows = new Map([
    ['f', { _id: 'f', table: 'facilities', name: 'Synthetic daycare', timezone: 'America/Vancouver', familyEmailMode: 'on', dailySummaryEmail: true }],
    ['owner', { _id: 'owner', table: 'users', facilityId: 'f', role: 'admin', email: 'owner@example.test' }],
    ['pa', { _id: 'pa', table: 'users', facilityId: 'f', role: 'parent', email: 'a@example.test' }],
    ['pb', { _id: 'pb', table: 'users', facilityId: 'f', role: 'parent', email: 'b@example.test', preferences: { notify: { messages: false, photos: false } } }],
    ['pt', { _id: 'pt', table: 'users', facilityId: 'f', role: 'parent', email: 'qa@example.invalid' }],
    ['ps', { _id: 'ps', table: 'users', facilityId: 'f', role: 'parent', email: 's@example.test', accessStatus: 'suspended' }],
    ['staff', { _id: 'staff', table: 'users', facilityId: 'f', role: 'staff', email: 'staff@example.test' }],
    ['a', { _id: 'a', table: 'children', facilityId: 'f', name: 'Ava Chen', first: 'Ava', room: 'Sprouts', parentUserId: 'pa' }],
    ['b', { _id: 'b', table: 'children', facilityId: 'f', name: 'Ben Brooks', first: 'Ben', room: 'Sprouts', parentUserId: 'pb' }],
    ['c', { _id: 'c', table: 'children', facilityId: 'f', name: 'Cleo Test', first: 'Cleo', room: 'Buds', parentUserId: 'pt' }],
    ['d', { _id: 'd', table: 'children', facilityId: 'f', name: 'Dan Susp', first: 'Dan', room: 'Sprouts', parentUserId: 'ps' }],
  ])
  let seq = 0
  const ctx = { rows, scheduled: [], db: {
    get: async id => structuredClone(rows.get(id) || null),
    insert: async (table, values) => { const id = `row${++seq}`; rows.set(id, { _id: id, _creationTime: Date.now() + seq, table, ...structuredClone(values) }); return id },
    patch: async (id, values) => { for (const [k, v] of Object.entries(values)) { if (v === undefined) delete rows.get(id)[k]; else rows.get(id)[k] = structuredClone(v) } },
    delete: async id => { rows.delete(id) },
    query: table => queryRows(() => [...rows.values()].filter(r => r.table === table).map(r => structuredClone(r))),
  }, scheduler: { runAfter: async (delay, ref, args) => ctx.scheduled.push({ delay, ref: ref.path, args: structuredClone(args) }) } }
  return ctx
}
const table = (c, name) => [...c.rows.values()].filter(r => r.table === name)

test('a message to a family creates a notice and one email, merges repeats and spaces emails 30 minutes apart', async () => {
  const c = fixture()
  await notify.noticeMessage(c, 'f', 'pa', 'conv1', 'Kiran', 'Please bring a blanket.')
  assert.equal(table(c, 'familyNotices').length, 1); assert.equal(table(c, 'noticeEmails').length, 1)
  assert.equal(table(c, 'noticeEmails')[0].heading, 'Kiran sent you a message')
  now += 5 * 60_000
  await notify.noticeMessage(c, 'f', 'pa', 'conv1', 'Kiran', 'And a spare shirt.')
  assert.equal(table(c, 'familyNotices').length, 1); assert.equal(table(c, 'familyNotices')[0].count, 2)
  assert.equal(table(c, 'noticeEmails').length, 1, 'no second email within 30 minutes')
  now += 40 * 60_000
  await notify.noticeMessage(c, 'f', 'pa', 'conv1', 'Kiran', 'See you tomorrow.')
  assert.equal(table(c, 'noticeEmails').length, 2)
  assert.equal(c.scheduled.filter(j => j.ref === 'familyNotify.deliver').length, 2)
})

test('parents who turned an email off still get the in-app notice; test, suspended and muted daycares get no email', async () => {
  const c = fixture()
  await notify.noticeMessage(c, 'f', 'pb', 'conv2', 'Kiran', 'Hello')           // pb muted messages
  await notify.noticeMessage(c, 'f', 'pt', 'conv3', 'Kiran', 'Hello')           // .invalid address
  await notify.noticeMessage(c, 'f', 'ps', 'conv4', 'Kiran', 'Hello')           // suspended
  assert.equal(table(c, 'noticeEmails').length, 0)
  assert.deepEqual(table(c, 'familyNotices').map(n => n.userId).sort(), ['pb', 'pt'])
  c.rows.get('f').familyEmailMode = 'off'
  await notify.noticeMessage(c, 'f', 'pa', 'conv5', 'Kiran', 'Hello')
  assert.equal(table(c, 'noticeEmails').length, 0); assert.equal(table(c, 'familyNotices').filter(n => n.userId === 'pa').length, 1)
})

test('photos and daily updates merge into one notice per day and never email on their own', async () => {
  const c = fixture()
  for (let i = 0; i < 3; i++) await notify.noticePhoto(c, 'f', { audience: 'family', childId: 'a', room: 'Sprouts' }, '2026-12-11')
  const mine = table(c, 'familyNotices').filter(n => n.userId === 'pa')
  assert.equal(mine.length, 1); assert.equal(mine[0].count, 3); assert.equal(mine[0].title, 'New photos of Ava')
  assert.equal(table(c, 'familyNotices').some(n => n.userId === 'pb'), false, 'other family does not see a one-family photo')
  await notify.noticePhoto(c, 'f', { audience: 'all', room: 'Sprouts' }, '2026-12-11')
  assert.deepEqual(table(c, 'familyNotices').map(n => n.userId).sort(), ['pa', 'pb'])  // room photo reaches both Sprouts families, not Buds
  await notify.noticeUpdate(c, 'f', c.rows.get('a'), { type: 'nap', title: 'Rest · Ava', durationMinutes: 80 }, '2026-12-11')
  assert.equal(table(c, 'noticeEmails').length, 0)
  assert.equal(table(c, 'familyNotices').find(n => n.userId === 'pa' && n.kind === 'update').body, 'Ava napped for 1 h 20 min.')
})

test('calendar notices reach the right rooms and read clearly', async () => {
  const c = fixture()
  const event = { _id: 'e1', title: 'Christmas party', kind: 'event', startDate: '2026-12-23', endDate: '2026-12-23', startTime: '10:00', endTime: '11:30', room: 'Sprouts', description: 'Wear something festive.' }
  await notify.noticeCalendar(c, 'f', event, 'New event: Christmas party', 'calendar:e1:1')
  assert.deepEqual(table(c, 'familyNotices').map(n => n.userId).sort(), ['pa', 'pb'])
  const email = table(c, 'noticeEmails').find(e => e.userId === 'pa')
  assert.equal(email.subject, 'New event: Christmas party · Synthetic daycare')
  assert.deepEqual(email.lines, ['Wednesday, December 23 at 10:00 a.m. to 11:30 a.m.', 'For: Sprouts', 'Wear something festive.'])
  const closure = { _id: 'e2', title: 'Christmas Day', kind: 'closure', startDate: '2026-12-25', endDate: '2026-12-25', description: '' }
  await notify.noticeCalendar(c, 'f', closure, 'Closure: Christmas Day', 'calendar:e2:1')
  assert.equal(table(c, 'noticeEmails').find(e => e.heading === 'Closure: Christmas Day' && e.userId === 'pa').lines.includes('The daycare is closed on this day.'), true)
})

test('event reminders go out once, at 8 a.m. local, the chosen days ahead', async () => {
  const c = fixture()
  c.rows.set('ev', { _id: 'ev', table: 'calendarEvents', facilityId: 'f', title: 'Show and tell', kind: 'event', startDate: '2026-12-18', endDate: '2026-12-18', description: '', remindDaysBefore: [7, 1] })
  const at = iso => notify.sendEventReminders.handler(c, { now: T(iso) })
  assert.equal((await at('2026-12-11T17:00:00Z')).sent, 0, '9 a.m. is not the reminder hour')
  assert.equal((await at('2026-12-11T16:10:00Z')).sent, 1)      // 8:10 a.m. Dec 11, 7 days before
  assert.equal(table(c, 'familyNotices').filter(n => n.userId === 'pa')[0].title, 'Show and tell is in 7 days')
  const before = table(c, 'noticeEmails').length
  await at('2026-12-11T16:40:00Z')                               // same hour again: no duplicates
  assert.equal(table(c, 'noticeEmails').length, before)
  await at('2026-12-17T16:10:00Z')                               // the day before
  assert.equal(table(c, 'familyNotices').some(n => n.title === 'Show and tell is tomorrow'), true)
})

test('the end-of-day summary is one email per parent, only when something happened', async () => {
  const c = fixture()
  const day = '2026-12-11'
  c.rows.set('m1', { _id: 'm1', table: 'activities', facilityId: 'f', childId: 'a', date: day, type: 'meal', title: 'Lunch' })
  c.rows.set('m2', { _id: 'm2', table: 'activities', facilityId: 'f', childId: 'a', date: day, type: 'meal', title: 'Snack' })
  c.rows.set('n1', { _id: 'n1', table: 'activities', facilityId: 'f', childId: 'a', date: day, type: 'nap', title: 'Nap', durationMinutes: 80 })
  c.rows.set('p1', { _id: 'p1', table: 'photos', facilityId: 'f', audience: 'family', childId: 'a', room: 'Sprouts', createdAt: T('2026-12-11T20:00:00Z') })
  const run = iso => notify.sendDailySummaries.handler(c, { now: T(iso) })
  assert.equal((await run('2026-12-11T17:30:00Z')).queued, 0, '9:30 a.m. is not summary time')
  assert.equal((await run('2026-12-12T00:30:00Z')).queued, 1)    // 4:30 p.m. Dec 11 Vancouver
  const mail = table(c, 'noticeEmails')[0]
  assert.equal(mail.userId, 'pa'); assert.equal(mail.subject, 'Today at Synthetic daycare')
  assert.deepEqual(mail.lines, ['Ava: 2 meals logged, napped 1 h 20 min, 1 new photo.'])
  await run('2026-12-12T00:50:00Z')
  assert.equal(table(c, 'noticeEmails').length, 1, 'never twice in a day')
  assert.equal(table(c, 'familyNotices').length, 0, 'the summary adds no extra bell item')
})

test('the daily summary only goes out when the director has turned it on', async () => {
  const c = fixture(); c.rows.get('f').dailySummaryEmail = false
  c.rows.set('m1', { _id: 'm1', table: 'activities', facilityId: 'f', childId: 'a', date: '2026-12-11', type: 'meal', title: 'Lunch' })
  assert.equal((await notify.sendDailySummaries.handler(c, { now: T('2026-12-12T00:30:00Z') })).queued, 0)
  c.rows.get('f').dailySummaryEmail = true
  assert.equal((await notify.sendDailySummaries.handler(c, { now: T('2026-12-12T00:30:00Z') })).queued, 1)
})

test('delivery claims check the family again and retry failures with a reason', async () => {
  const c = fixture()
  await notify.noticeMessage(c, 'f', 'pa', 'conv1', 'Kiran', 'Hi')
  const id = table(c, 'noticeEmails')[0]._id
  const claimed = await notify.claim.handler(c, { id })
  assert.equal(claimed.email, 'a@example.test'); assert.equal(claimed.ctaUrl, 'https://mitten.care/app?open=messages')
  await notify.finish.handler(c, { id, deliveryToken: claimed.deliveryToken, ok: false, reason: 'smtp-sign-in-rejected' })
  assert.equal(c.rows.get(id).status, 'retrying'); assert.equal(c.rows.get(id).error, 'smtp-sign-in-rejected')
  c.rows.get('pa').preferences = { notify: { messages: false } }
  assert.equal(await notify.claim.handler(c, { id }), null)
  assert.equal(c.rows.get(id).status, 'skipped')
})

test('the email shows the daycare, the message and one button, with everything escaped', () => {
  const { text, html } = renderNotice({ facility: 'Sunny <Days>', heading: 'Kiran sent you a message', lines: ['Hello <b>there</b> & welcome'], ctaLabel: 'Open the conversation', ctaUrl: 'https://mitten.care/app?open=messages' })
  assert.match(text, /Open the conversation:\nhttps:\/\/mitten\.care\/app\?open=messages/)
  assert.ok(html.includes('Hello &lt;b&gt;there&lt;/b&gt; &amp; welcome')); assert.ok(html.includes('Sunny &lt;Days&gt;')); assert.equal(html.includes('<b>there</b>'), false)
})

test('the relay accepts only well-formed notices from Mitten and sends text plus HTML', async () => {
  process.env.MITTEN_OWNER_EVENTS_KEY = 'k'; process.env.MITTEN_SMTP_PASSWORD = 'p'; delete process.env.RESEND_API_KEY
  const sent = []; globalThis.__mail = () => ({ sendMail: async m => { sent.push(m) } })
  const res = () => { const r = { state: { status: 0, body: null }, setHeader() {}, status(s) { r.state.status = s; return r }, json(b) { r.state.body = b; return r } }; return r }
  const body = { id: 'abc123', email: 'p@example.test', facility: 'Synthetic daycare', subject: 'Today at Synthetic daycare', heading: 'Here is today', lines: ['Ava: 2 meals logged.'], ctaLabel: 'Open', ctaUrl: 'https://mitten.care/app?open=home' }
  let r = res(); await relay({ method: 'POST', headers: {}, body }, r); assert.equal(r.state.status, 401)
  r = res(); await relay({ method: 'POST', headers: { authorization: 'Bearer k' }, body: { ...body, ctaUrl: 'https://evil.example/phish' } }, r); assert.equal(r.state.status, 400)
  r = res(); await relay({ method: 'POST', headers: { authorization: 'Bearer k' }, body }, r)
  assert.equal(r.state.status, 200); assert.ok(sent[0].html.includes('Ava: 2 meals logged.')); assert.match(sent[0].text, /Open:\nhttps:\/\/mitten\.care\/app\?open=home/)
  assert.equal(sent[0].from.startsWith('Synthetic daycare via Mitten <'), true)
})
