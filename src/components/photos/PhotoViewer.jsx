import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Download, Heart, Loader2, Share2, Trash2, X } from 'lucide-react'
import { useProtectedMedia } from '../../lib/useProtectedMedia.js'
import { fileName } from '../../lib/photos.js'

const touchDevice = () => window.matchMedia?.('(pointer: coarse)').matches
const EXTENSION = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }

// Full screen, one picture at a time: swipe or arrow keys to move between them.
export function PhotoViewer({ shots, current, onSelect, onClose, onLike, liking, onRemove, showNames }) {
  const index = shots.findIndex(shot => shot.key === current)
  const shot = shots[index]
  // Load this picture and its neighbours, so moving between them feels instant.
  const near = useProtectedMedia([shots[index], shots[index + 1], shots[index - 1]].filter(Boolean).map(item => ({ key: item.key, imageId: item.imageId, imageUrl: item.imageUrl })))
  const full = near[0]?.imageUrl || null
  const ref = useRef(null)
  const swipe = useRef(null)
  const [file, setFile] = useState(null)
  const step = amount => { const next = shots[index + amount]; if (next) onSelect(next.key) }
  const keys = useRef()
  keys.current = event => {
    if (event.key === 'Escape') onClose()
    if (event.key === 'ArrowLeft') step(-1)
    if (event.key === 'ArrowRight') step(1)
    if (event.key === 'Tab') {
      const controls = [...(ref.current?.querySelectorAll('button:not([disabled])') || [])]
      const first = controls[0], last = controls[controls.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
  }
  useEffect(() => {
    const previous = document.activeElement
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    ref.current?.querySelector('button')?.focus()
    const key = event => keys.current(event)
    document.addEventListener('keydown', key)
    return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', key); previous?.focus?.() }
  }, [])
  // Sharing must happen straight from the tap, so have the file ready beforehand.
  useEffect(() => {
    let live = true
    setFile(null)
    if (full) fetch(full).then(response => response.blob()).then(blob => { if (live) setFile(new File([blob], `${fileName(shot)}.${EXTENSION[blob.type] || 'jpg'}`, { type: blob.type })) }).catch(() => {})
    return () => { live = false }
  }, [full])
  if (!shot) return null

  const canShare = !!file && touchDevice() && !!navigator.canShare?.({ files: [file] })
  const save = () => {
    if (canShare) { navigator.share({ files: [file] }).catch(() => {}); return }
    const link = document.createElement('a')
    link.href = full
    link.download = file?.name || `${fileName(shot)}.jpg`
    link.click()
  }
  const touchStart = event => { swipe.current = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null }
  const touchEnd = event => {
    const from = swipe.current
    swipe.current = null
    if (!from || (window.visualViewport?.scale || 1) > 1.05) return // zoomed in: the finger is panning
    const dx = event.changedTouches[0].clientX - from.x, dy = event.changedTouches[0].clientY - from.y
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1)
    else if (dy > 110 && dy > Math.abs(dx) * 1.5) onClose()
  }
  const when = shot.createdAt ? new Date(shot.createdAt).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : shot.time
  const title = shot.names.length ? shot.names.join(showNames ? ', ' : ' and ') : shot.room && shot.room !== 'All rooms' ? `${shot.room} class` : 'Class moment'
  const round = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 disabled:opacity-30'
  // On the page body: an animated screen would otherwise trap a fixed overlay inside itself.
  return createPortal(<section ref={ref} role="dialog" aria-modal="true" aria-label="Photo viewer" className="fixed inset-0 z-[70] flex flex-col bg-black text-white" style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}>
    <header className="flex shrink-0 items-center gap-3 px-3 py-2">
      <button type="button" aria-label="Close full photo" onClick={onClose} className={round}><X size={22} /></button>
      <div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">{title}</p><p className="truncate text-xs text-white/60">{when}</p></div>
      <p className="shrink-0 text-xs text-white/50">{index + 1} of {shots.length}</p>
    </header>
    <div className="relative flex min-h-0 flex-1 items-center justify-center" onTouchStart={touchStart} onTouchEnd={touchEnd}>
      {full || shot.thumbUrl ? <img key={shot.key} src={full || shot.thumbUrl} alt={shot.caption || 'A moment shared by your daycare'} className={`absolute inset-0 h-full w-full object-contain ${full ? '' : 'blur-sm'}`} />
        : <p role="status" className="p-6 text-sm text-white/60">{near[0]?.imageError ? 'Photo could not load.' : 'Loading photo…'}</p>}
      {!full && !near[0]?.imageError && shot.thumbUrl && <Loader2 size={30} className="absolute animate-spin text-white" />}
      {near[0]?.imageError && <button type="button" onClick={() => near[0].retryImage?.()} className="absolute bottom-4 rounded-full bg-white px-4 py-2 text-sm font-bold text-slate-900">Retry photo</button>}
      <button type="button" aria-label="Previous photo" disabled={index <= 0} onClick={() => step(-1)} className={`${round} absolute left-3 hidden sm:flex`}><ChevronLeft size={24} /></button>
      <button type="button" aria-label="Next photo" disabled={index >= shots.length - 1} onClick={() => step(1)} className={`${round} absolute right-3 hidden sm:flex`}><ChevronRight size={24} /></button>
    </div>
    <footer className="shrink-0 px-4 pb-3 pt-2">
      {shot.caption && shot.caption !== 'New moment' && <p className="mx-auto mb-2 max-h-24 max-w-2xl overflow-y-auto break-words text-center text-sm">{shot.caption}</p>}
      <div className="mx-auto flex max-w-md items-center justify-center gap-3">
        <button type="button" disabled={liking} aria-pressed={!!shot.liked} aria-label={`${shot.liked ? 'Remove' : 'Add'} reaction to ${shot.caption || 'this photo'}`} onClick={() => onLike(shot)} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white/10 px-4 text-sm font-bold">{liking ? <Loader2 size={18} className="animate-spin" /> : <Heart size={18} className={shot.liked ? 'fill-coral-500 text-coral-500' : ''} />}{shot.likes}</button>
        <button type="button" disabled={!full} onClick={save} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-5 text-sm font-bold text-slate-900 disabled:opacity-40">{canShare ? <Share2 size={18} /> : <Download size={18} />}{canShare ? 'Save or share' : 'Save photo'}</button>
        {onRemove && <button type="button" aria-label="Delete photo" onClick={() => onRemove(shot)} className={round}><Trash2 size={18} /></button>}
      </div>
    </footer>
  </section>, document.body)
}
