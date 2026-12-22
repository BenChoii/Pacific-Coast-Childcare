import { useState } from 'react'
import { useQuery } from 'convex/react'
import { ChevronRight } from 'lucide-react'
import { api } from '../../../convex/_generated/api'
import { useApp } from '../../context/AppContext.jsx'
import { Card } from '../ui.jsx'
import { useThumbs } from '../../lib/useProtectedMedia.js'
import { groupShots, lastSeen } from '../../lib/photos.js'
import { PhotoTile } from './PhotoTile.jsx'
import { PhotoViewer } from './PhotoViewer.jsx'
import { useLikes } from './useLikes.js'

// The first thing a parent wants: their child, right on the home screen.
export default function FamilyPhotos({ child }) {
  const { photos: demoPhotos, viewer, facility, setView } = useApp()
  const live = !!viewer?.id && !facility?.isDemo
  const rows = useQuery(api.photos.list, live ? { childId: child.id, limit: 24 } : 'skip')
  const source = live ? rows : demoPhotos
  const { apply, like, liking } = useLikes()
  const shots = useThumbs(apply(groupShots(source || []))).slice(0, 12)
  const [open, setOpen] = useState(null)
  const [seen] = useState(() => lastSeen(viewer?.id))
  return <Card>
    <div className="flex items-center justify-between gap-3">
      <h3 className="text-xl">Photos of {child.first}</h3>
      <button type="button" className="inline-flex min-h-11 items-center gap-1 text-sm font-bold text-brand-700" onClick={() => setView('photos')}>See all<ChevronRight size={16} /></button>
    </div>
    {source === undefined ? <p role="status" className="mt-2 text-sm text-slate-500">Loading photos…</p>
      : !shots.length ? <p className="mt-2 text-sm text-slate-500">No photos yet. When your daycare shares one of {child.first}, it shows up here.</p>
      : <div className="-mx-1 mt-2 flex snap-x gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:grid sm:grid-cols-4 sm:overflow-visible lg:grid-cols-6">
        {shots.map((shot, i) => <PhotoTile key={shot.key} shot={shot} onOpen={setOpen} isNew={seen > 0 && shot.createdAt > seen} className={`w-[38vw] max-w-[180px] shrink-0 snap-start sm:w-auto sm:max-w-none ${i >= 8 ? 'sm:hidden' : i >= 6 ? 'lg:hidden' : ''}`} />)}
      </div>}
    {open && <PhotoViewer shots={shots} current={open} onSelect={setOpen} onClose={() => setOpen(null)} onLike={like} liking={liking(open)} />}
  </Card>
}
