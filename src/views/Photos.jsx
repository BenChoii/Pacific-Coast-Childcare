import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { Camera } from 'lucide-react'
import { api } from '../../convex/_generated/api'
import { useApp } from '../context/AppContext.jsx'
import { useThumbs } from '../lib/useProtectedMedia.js'
import { errorText } from '../lib/errors.js'
import { dayKey } from '../lib/careData.js'
import { byDay, dayLabel, groupShots, lastSeen, markSeen, takePhotoRequest } from '../lib/photos.js'
import { SectionHeader, KnitEmpty } from '../components/ui.jsx'
import { PhotoTile } from '../components/photos/PhotoTile.jsx'
import { PhotoViewer } from '../components/photos/PhotoViewer.jsx'
import { PhotoComposer } from '../components/photos/PhotoComposer.jsx'
import { useLikes } from '../components/photos/useLikes.js'

const PAGE_SIZE = 60

export default function Photos({ canPost = false }) {
  const { photos: demoPhotos, postPhoto, childrenList, pushToast, viewer, facility } = useApp()
  const live = !!viewer?.id && !facility?.isDemo
  const [filter, setFilter] = useState({ kind: 'all', childId: '' })
  const scope = `${viewer?.id || 'demo'}:${facility?.id || ''}:${filter.childId}`
  const [archive, setArchive] = useState({ scope, records: [], before: undefined })
  const previous = archive.scope === scope ? archive.records : []
  const before = archive.scope === scope ? archive.before : undefined
  const page = useQuery(api.photos.list, live ? { limit: PAGE_SIZE, ...(filter.childId ? { childId: filter.childId, individualOnly: true } : {}), ...(before ? { before } : {}) } : 'skip')
  const all = live ? [...new Map([...previous, ...(page || [])].map(row => [row.id, row])).values()] : demoPhotos
  const rows = filter.kind === 'class' ? all.filter(row => row.audience !== 'family') : !live && filter.childId ? all.filter(row => row.childId === filter.childId) : all
  const [error, setError] = useState('')
  const { apply, like, liking } = useLikes(setError)
  const shots = useThumbs(apply(groupShots(rows)))
  const loading = live && page === undefined
  const more = live && page?.length === PAGE_SIZE
  const [asked] = useState(() => canPost ? takePhotoRequest() : null)
  const [composing, setComposing] = useState(!!asked)
  const [open, setOpen] = useState(null)
  const [seen] = useState(() => lastSeen(viewer?.id))
  const removePhoto = useMutation(api.photos.remove)
  const sentinel = useRef(null)
  const today = dayKey(Date.now(), facility?.timezone)

  // Remember what has been looked at, so only newer pictures are flagged next time.
  useEffect(() => () => markSeen(viewer?.id), [viewer?.id])
  const loadEarlier = () => {
    const last = page?.[page.length - 1]
    if (last?._creationTime) setArchive({ scope, records: all, before: last._creationTime })
  }
  // Load older photos as the person scrolls towards them.
  useEffect(() => {
    if (!more || !sentinel.current || typeof IntersectionObserver === 'undefined') return
    const watcher = new IntersectionObserver(entries => { if (entries[0].isIntersecting) loadEarlier() }, { rootMargin: '600px' })
    watcher.observe(sentinel.current)
    return () => watcher.disconnect()
  }, [more, before, page])

  const refresh = () => setArchive({ scope, records: [], before: undefined })
  const remove = async shot => {
    const families = shot.names.length > 1 ? ` for all ${shot.names.length} tagged children` : ''
    if (!window.confirm(`Delete this photo${families}? Families will no longer see it.`)) return
    try { await removePhoto({ id: shot.ids[0], everywhere: true }); setOpen(null); refresh(); pushToast('Photo deleted', { emoji: '🗑️' }) }
    catch (e) { setOpen(null); setError(errorText(e, 'That photo could not be deleted. Please try again.')) }
  }

  const chip = (key, label, active, next) => <button type="button" key={key} aria-pressed={active} onClick={() => setFilter(next)} className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-bold ${active ? 'bg-slate-900 text-white' : 'border border-line bg-white text-slate-600'}`}>{label}</button>
  return <div className="space-y-5">
    <SectionHeader title="Photos" subtitle={canPost ? 'Share a moment with one child, a few, or a whole class' : 'Moments shared with your family and your child’s class'}
      action={canPost && !composing ? <button type="button" onClick={() => setComposing(true)} className="btn-grape"><Camera size={18} />Share photos</button> : null} />
    {error && <p role="alert" className="rounded-2xl bg-coral-50 p-4 text-sm text-coral-700">{error}</p>}
    {canPost && composing && <PhotoComposer childrenList={childrenList} initialChild={asked && asked !== 'new' ? asked : null} share={postPhoto}
      onDone={() => setComposing(false)}
      onShared={({ count, audience }) => { pushToast(`${count === 1 ? 'Photo' : `${count} photos`} shared with ${audience} 📸`, { emoji: '📸', tone: 'grape' }); refresh() }} />}
    {childrenList.length > 0 && !composing && <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Filter photos">
      {chip('all', 'All', filter.kind === 'all' && !filter.childId, { kind: 'all', childId: '' })}
      {childrenList.map(child => chip(child.id, canPost ? child.first || child.name : `${child.first || child.name} only`, filter.childId === child.id, { kind: 'all', childId: child.id }))}
      {chip('class', 'Class', filter.kind === 'class', { kind: 'class', childId: '' })}
    </div>}
    {loading && !shots.length ? <p role="status" className="rounded-2xl bg-white p-5 text-sm text-slate-500">Loading shared photos…</p>
      : !shots.length ? <KnitEmpty image="/cinema/spots/camera.webp" title="No photos here yet" hint={canPost ? 'Share the first photo with a child or a class.' : 'Photos appear here when an educator shares them with your child or class.'} />
      : byDay(shots).map(([date, list]) => <section key={date || 'earlier'} aria-label={dayLabel(date, today)}>
        <h3 className="mb-2 flex items-baseline gap-2 text-base">{dayLabel(date, today)}<span className="text-xs font-semibold text-slate-400">{list.length}</span></h3>
        <div className="grid grid-cols-3 gap-1 sm:grid-cols-4 sm:gap-2 lg:grid-cols-6">
          {list.map(shot => <PhotoTile key={shot.key} shot={shot} onOpen={setOpen} showNames={canPost || childrenList.length > 1} isNew={!canPost && seen > 0 && shot.createdAt > seen} />)}
        </div>
      </section>)}
    {more && <div ref={sentinel} className="flex justify-center"><button type="button" disabled={loading} onClick={loadEarlier} className="btn-ghost">{loading ? 'Loading earlier photos…' : 'Load earlier photos'}</button></div>}
    {open && <PhotoViewer shots={shots} current={open} onSelect={key => { setOpen(key); if (more && !loading && shots.findIndex(shot => shot.key === key) >= shots.length - 3) loadEarlier() }} onClose={() => setOpen(null)} onLike={like} liking={liking(open)} onRemove={canPost && live ? remove : null} showNames={canPost} />}
  </div>
}
