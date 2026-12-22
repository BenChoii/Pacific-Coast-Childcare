import { useQuery } from 'convex/react'
import { Camera } from 'lucide-react'
import { api } from '../../../convex/_generated/api'
import { useApp } from '../../context/AppContext.jsx'
import { Card } from '../ui.jsx'
import { askForPhotoOf, childrenWithoutPhoto } from '../../lib/photos.js'
import { dayKey } from '../../lib/careData.js'

// For staff: whose family has not had a photo today.
export default function PhotoCoverage() {
  const { childrenList, facility, viewer, setView } = useApp()
  const live = !!viewer?.id && !facility?.isDemo
  const rows = useQuery(api.photos.list, live && childrenList.length ? { date: dayKey(Date.now(), facility?.timezone), limit: 500 } : 'skip')
  if (!live || rows === undefined || !childrenList.length) return null
  const missing = childrenWithoutPhoto(childrenList, rows)
  const open = childId => { if (childId) askForPhotoOf(childId); else askForPhotoOf('new'); setView('photos') }
  return <Card>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0"><h3 className="text-xl">Photos today</h3><p className="mt-1 text-sm text-slate-500">{missing.length ? `${childrenList.length - missing.length} of ${childrenList.length} children’s families have a photo.` : 'Every family has a photo today.'}</p></div>
      <button type="button" className="btn-primary" onClick={() => open()}><Camera size={17} />Share photos</button>
    </div>
    {missing.length > 0 && <div className="mt-3 flex flex-wrap items-center gap-2"><span className="text-xs font-bold text-slate-400">Still waiting:</span>
      {missing.map(child => <button type="button" key={child.id} onClick={() => open(child.id)} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-white px-3 text-sm font-bold text-slate-600"><span aria-hidden="true">{child.emoji}</span>{child.first || child.name}</button>)}
    </div>}
  </Card>
}
