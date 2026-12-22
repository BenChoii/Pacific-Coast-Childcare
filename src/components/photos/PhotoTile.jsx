import { Heart, Loader2, RefreshCw } from 'lucide-react'

export function PhotoTile({ shot, onOpen, showNames, isNew, className = '' }) {
  const who = !showNames ? '' : shot.names.length ? shot.names.join(', ') : shot.audience !== 'family' && shot.room ? `${shot.room} class` : ''
  const label = `Open photo${shot.names.length ? ` of ${shot.names.join(' and ')}` : ''}${shot.caption && shot.caption !== 'New moment' ? `: ${shot.caption}` : ''}`
  return <div className={`relative aspect-square overflow-hidden rounded-xl bg-slate-100 sm:rounded-2xl ${className}`}>
    {shot.thumbUrl ? <button type="button" aria-label={label} onClick={() => onOpen(shot.key)} className="block h-full w-full"><img loading="lazy" decoding="async" src={shot.thumbUrl} alt="" className="h-full w-full object-cover transition hover:scale-[1.03]" /></button>
      : shot.thumbLoading ? <div role="status" aria-label="Loading photo" className="flex h-full items-center justify-center"><Loader2 size={22} className="animate-spin text-brand-500" /></div>
      : shot.thumbError || shot.imageId ? <div className="flex h-full flex-col items-center justify-center gap-1 p-2 text-center"><p className="text-xs text-slate-500">Photo could not load.</p><button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={() => shot.retryThumb?.()}><RefreshCw size={13} />Retry photo</button></div>
      : <button type="button" aria-label={label} onClick={() => onOpen(shot.key)} className={`flex h-full w-full items-center justify-center bg-gradient-to-br text-4xl ${shot.gradient || 'from-brand-400 to-grape-500'}`}>{shot.emoji}</button>}
    {isNew && <span className="pointer-events-none absolute right-1.5 top-1.5 rounded-full bg-coral-500 px-2 py-0.5 text-[10px] font-bold text-white shadow">New</span>}
    {who && <span className="pointer-events-none absolute bottom-1.5 left-1.5 max-w-[75%] truncate rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-bold text-white">{who}</span>}
    {shot.likes > 0 && <span className="pointer-events-none absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white"><Heart size={11} className="fill-current" />{shot.likes}</span>}
  </div>
}
