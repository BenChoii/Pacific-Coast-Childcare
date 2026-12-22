import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

// The photo components with isolated hook adapters. These check state, error and
// resource behaviour; layout, swiping and focus are checked in a real browser.
const root = fileURLToPath(new URL('../', import.meta.url))
const hooks = `const slot=init=>{const h=globalThis.__ui,i=h.cursor++;if(!(i in h.slots))h.slots[i]=init();return h.slots[i]};
export const useState=init=>{const s=slot(()=>({value:typeof init==='function'?init():init}));return[s.value,next=>{const value=typeof next==='function'?next(s.value):next;if(!Object.is(value,s.value)){s.value=value;globalThis.__ui.dirty=true}}]}
export const useRef=value=>slot(()=>({current:value}))
export const useEffect=(fn,deps)=>{const s=slot(()=>({}));if(!s.deps||deps.some((v,i)=>!Object.is(v,s.deps[i])))globalThis.__ui.effects.push(()=>{s.cleanup?.();s.cleanup=fn();s.deps=deps})}`
async function load(entry) {
  const output = await build({ entryPoints: [root + entry], bundle: true, write: false, platform: 'node', format: 'esm', jsx: 'automatic', logLevel: 'silent', plugins: [{ name: 'ui', setup(b) {
    b.onResolve({ filter: /^react$|^react\/jsx-runtime$|^lucide-react$|\/ui\.jsx$|\/context\/AppContext\.jsx$/ }, a => ({ path: a.path, namespace: 'mock' }))
    b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({ contents:
      path === 'react' ? hooks :
      path === 'react/jsx-runtime' ? 'export const jsx=(type,props)=>({type,props}),jsxs=jsx,Fragment="fragment";' :
      path === 'lucide-react' ? 'export const Camera="i",Check="i",ImagePlus="i",Loader2="i",X="i",Heart="i",RefreshCw="i";' :
      path.includes('AppContext') ? 'export const useApp=()=>globalThis.__ui.app;' : 'export const Card="card";' }))
  } }] })
  return import(`data:text/javascript;base64,${Buffer.from(output.outputFiles[0].text).toString('base64')}`)
}
const { PhotoComposer } = await load('src/components/photos/PhotoComposer.jsx')
const { PhotoTile } = await load('src/components/photos/PhotoTile.jsx')
const { useLikes } = await load('src/components/photos/useLikes.js')
const photos = await import(root + 'src/lib/photos.js')

function mount(component, props = {}, app = {}) {
  const h = globalThis.__ui = { cursor: 0, slots: [], effects: [], dirty: false, app }
  const render = () => { globalThis.__ui = h; let loops = 0; do { h.dirty = false; h.cursor = 0; h.effects = []; h.tree = component(props); for (const effect of h.effects) effect(); assert.ok(++loops < 10) } while (h.dirty); return h.tree }
  render()
  return { h, render, cleanup: () => { for (const slot of h.slots) slot?.cleanup?.() } }
}
function nodes(tree) { if (tree == null || typeof tree !== 'object') return []; if (Array.isArray(tree)) return tree.flatMap(nodes); return [tree, ...Object.values(tree.props || {}).flatMap(nodes)] }
function text(tree) { if (tree == null || tree === false) return ''; if (typeof tree === 'string' || typeof tree === 'number') return String(tree); if (Array.isArray(tree)) return tree.map(text).join(' '); return text(tree.props?.children) }
const find = (f, p) => nodes(f.h.tree).find(p)
const button = (f, label) => find(f, n => n.type === 'button' && text(n).replace(/\s+/g, ' ').trim() === label)
const kids = [{ id: 'kid', name: 'Ann Lee', first: 'Ann', room: 'Cubs', emoji: 'a' }, { id: 'two', name: 'Bo Day', first: 'Bo', room: 'Owls', emoji: 'b' }]
const jpg = name => ({ type: 'image/jpeg', size: 100, name })

test('a draft survives a failed send, shares with every picked child, and releases its previews', async () => {
  const create = URL.createObjectURL, revoke = URL.revokeObjectURL; let next = 0; const revoked = []
  URL.createObjectURL = () => `blob:preview-${++next}`; URL.revokeObjectURL = url => revoked.push(url)
  const sent = []; let online = false, done = 0, shared
  const f = mount(PhotoComposer, { childrenList: kids, share: async value => { if (!online) throw Error('network'); sent.push(value) }, onDone: () => done++, onShared: value => { shared = value } })
  try {
    const choose = () => find(f, n => n.type === 'input' && n.props['aria-label'] === 'Choose a photo')
    const previews = () => nodes(f.h.tree).filter(n => n.type === 'img' && n.props.alt?.startsWith('Selected')).length
    choose().props.onChange({ target: { files: [jpg('one.jpg')], value: 'x' } }); f.render()
    assert.equal(button(f, 'Share photo').props.disabled, true, 'nothing is shared before someone is picked')
    button(f, 'a Ann').props.onClick(); f.render(); button(f, 'b Bo').props.onClick(); f.render()
    assert.match(text(f.h.tree), /Only\s+Ann and Bo\s*’s\s+families\s+will see it/)
    find(f, n => n.type === 'textarea').props.onChange({ target: { value: 'Painting' } }); f.render()
    await button(f, 'Share photo').props.onClick(); f.render()
    assert.match(text(f.h.tree), /could not be shared/); assert.equal(find(f, n => n.type === 'textarea').props.value, 'Painting'); assert.equal(previews(), 1); assert.equal(done, 0)
    choose().props.onChange({ target: { files: [jpg('two.jpg')], value: 'y' } }); f.render(); assert.equal(previews(), 2, 'a second pick adds to the first')
    online = true
    await button(f, 'Share 2 photos').props.onClick(); f.render()
    assert.deepEqual(sent.map(value => value.childIds), [['kid', 'two'], ['kid', 'two']]); assert.equal(shared.count, 2); assert.equal(shared.audience, 'Ann and Bo’s families'); assert.equal(done, 1); assert.equal(previews(), 0)
  } finally { f.cleanup(); URL.createObjectURL = create; URL.revokeObjectURL = revoke }
  assert.equal(new Set(revoked).size, next, 'every preview URL was released')
})

test('when one photo of a batch fails, only that one stays behind to retry', async () => {
  const create = URL.createObjectURL, revoke = URL.revokeObjectURL; URL.createObjectURL = file => `blob:${file.name}`; URL.revokeObjectURL = () => {}
  const f = mount(PhotoComposer, { childrenList: kids, initialChild: 'kid', share: async ({ file }) => { if (file.name === 'b') throw Error('network') }, onDone: () => assert.fail('draft must stay open'), onShared: () => {} })
  try {
    find(f, n => n.props?.['aria-label'] === 'Choose a photo').props.onChange({ target: { files: ['a', 'b', 'c'].map(jpg), value: '' } }); f.render()
    await button(f, 'Share 3 photos').props.onClick(); f.render()
    assert.deepEqual(nodes(f.h.tree).filter(n => n.type === 'img').map(n => n.props.src), ['blob:b'])
    assert.match(text(f.h.tree), /2 shared/)
  } finally { f.cleanup(); URL.createObjectURL = create; URL.revokeObjectURL = revoke }
})

test('a tile distinguishes a loading picture from a failed one and offers a real retry', () => {
  let retried = 0
  const tile = shot => PhotoTile({ shot: { key: 'k', names: [], likes: 0, imageId: 'x', ...shot }, onOpen: () => {} })
  assert.ok(nodes(tile({ thumbLoading: true })).some(n => n.props?.['aria-label'] === 'Loading photo'))
  const failed = tile({ thumbError: true, retryThumb: () => retried++ })
  assert.match(text(failed), /Photo could not load/)
  nodes(failed).find(n => n.type === 'button').props.onClick(); assert.equal(retried, 1)
})

test('a failed reaction stays unchanged and a successful one shows only after the server accepts it', async () => {
  let errors = [], answer
  const app = { likePhoto: async () => { throw Error('network') } }
  const shot = { key: 'k', ids: ['p'], likes: 2, liked: false }
  const f = mount(() => useLikes(message => errors.push(message)), {}, app)
  await f.h.tree.like(shot); f.render()
  assert.equal(errors.length, 1); assert.equal(f.h.tree.apply([shot])[0].likes, 2)
  app.likePhoto = () => new Promise(resolve => { answer = resolve }); f.render()
  const pending = f.h.tree.like(shot); f.render()
  assert.equal(f.h.tree.liking('k'), true); assert.equal(f.h.tree.apply([shot])[0].liked, false)
  answer({ liked: true }); await pending; f.render()
  assert.deepEqual([f.h.tree.apply([shot])[0].liked, f.h.tree.apply([shot])[0].likes], [true, 3])
  // The live query then returns the updated row: the like must not be counted twice.
  assert.equal(f.h.tree.apply([{ ...shot, liked: true, likes: 3 }])[0].likes, 3)
})

test('rows for the same picture group into one, under day headings, and coverage counts both kinds', () => {
  const rows = [{ id: '1', imageId: 'a', audience: 'family', childId: 'kid', childName: 'Ann Lee', date: '2026-12-22', likes: 1 }, { id: '2', imageId: 'a', audience: 'family', childId: 'two', childName: 'Bo Day', date: '2026-12-22', likes: 1, liked: true }, { id: '3', imageId: 'b', audience: 'all', room: 'Owls', date: '2026-12-21', likes: 0 }]
  const shots = photos.groupShots(rows)
  assert.deepEqual(shots.map(s => [s.key, s.ids, s.names, s.likes, s.liked]), [['a', ['1', '2'], ['Ann', 'Bo'], 2, true], ['b', ['3'], [], 0, false]])
  assert.deepEqual(photos.byDay(shots).map(([date, list]) => [photos.dayLabel(date, '2026-12-22'), list.length]), [['Today', 1], ['Yesterday', 1]])
  assert.match(photos.dayLabel('2026-12-18', '2026-12-22'), /Friday, December 18/)
  assert.deepEqual(photos.childrenWithoutPhoto(kids, [rows[0]]).map(c => c.id), ['two'])
  assert.deepEqual(photos.childrenWithoutPhoto(kids, [rows[2]]).map(c => c.id), ['kid'])
})

test('the photo route uses stable component types so a context update does not remount its composer', async () => {
  const app = await readFile(root + 'src/App.jsx', 'utf8')
  assert.doesNotMatch(app, /render:\s*\(\)\s*=>\s*<Photos\b/)
  assert.match(app, /render:\s*Photos\b/); assert.match(app, /render:\s*PostPhotos\b/)
})
