import { useEffect, useRef, useState } from 'react'
import { Camera, Check, ImagePlus, Loader2, X } from 'lucide-react'
import { Card } from '../ui.jsx'
import { errorText } from '../../lib/errors.js'
import { holdUpdates } from '../../lib/appUpdate.js'

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
export const MAX_AT_ONCE = 20
const lastRoom = () => { try { return localStorage.getItem('mitten-photo-room') || '' } catch { return '' } }
const list = names => names.length > 2 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join(' and ')

export function PhotoComposer({ childrenList, initialChild, share, onDone, onShared }) {
  const [files, setFiles] = useState([])
  const [previews, setPreviews] = useState([])
  const [mode, setMode] = useState('children')
  const [picked, setPicked] = useState(initialChild ? [initialChild] : [])
  const [room, setRoom] = useState(lastRoom)
  const [caption, setCaption] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(0)
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const camera = useRef(null), library = useRef(null)
  const rooms = [...new Set(childrenList.map(child => child.room?.trim()).filter(name => name && name !== 'Unassigned' && name !== 'All rooms'))].sort()
  const chosen = childrenList.filter(child => picked.includes(child.id))

  useEffect(() => {
    const urls = files.map(file => URL.createObjectURL(file))
    setPreviews(urls)
    return () => urls.forEach(url => URL.revokeObjectURL(url))
  }, [files])
  // Do not let the app update itself underneath a photo that has not been sent.
  useEffect(() => { holdUpdates('photos', files.length > 0 || busy); return () => holdUpdates('photos', false) }, [files.length, busy])

  const add = incoming => {
    const all = [...incoming]
    if (!all.length || busy) return
    const good = all.filter(file => IMAGE_TYPES.includes(file.type) && file.size <= 20 * 1024 * 1024)
    setFiles(current => [...current, ...good].slice(0, MAX_AT_ONCE))
    setError(good.length < all.length ? 'Choose JPEG, PNG, WebP or GIF images smaller than 20 MB. Your current draft has been kept.'
      : files.length + good.length > MAX_AT_ONCE ? `Share up to ${MAX_AT_ONCE} photos at a time.` : '')
  }
  const pickFile = event => { add(event.target.files || []); event.target.value = '' }
  const ready = files.length && (mode === 'class' ? rooms.includes(room) : chosen.length)

  const submit = async () => {
    if (busy) return
    if (!files.length) { setError('Choose a photo first.'); return }
    if (mode === 'children' && !chosen.length) { setError('Pick who is in the photo.'); return }
    if (mode === 'class' && !rooms.includes(room)) { setError('Choose the class to share this photo with.'); return }
    setBusy(true); setError(''); setSent(0)
    const failed = []
    let done = 0, reason = null
    // Each picture goes on its own, so one that fails does not stop the rest.
    for (const file of files) {
      try {
        await share({ file, caption: caption.trim(), audience: mode === 'class' ? 'all' : 'family', room: mode === 'class' ? room : chosen[0].room,
          ...(mode === 'class' ? {} : { childIds: chosen.map(child => child.id), childId: chosen[0].id, childName: chosen[0].name }) })
        setSent(++done)
      } catch (e) { failed.push(file); reason = e }
    }
    setBusy(false)
    if (done) {
      if (mode === 'class') { try { localStorage.setItem('mitten-photo-room', room) } catch { /* private mode */ } }
      onShared({ count: done, audience: mode === 'class' ? `${room} families` : `${list(chosen.map(child => child.first || child.name))}’s ${chosen.length === 1 ? 'family' : 'families'}` })
    }
    // Keep only what has not gone out, so trying again cannot post duplicates.
    setFiles(failed)
    if (failed.length) setError(errorText(reason, done ? `${done} shared. ${failed.length} could not be shared and ${failed.length === 1 ? 'is' : 'are'} still here to retry.` : 'The photo could not be shared. Your photo, caption and audience are still here. Please try again.'))
    else { setCaption(''); setPicked([]); onDone() }
  }

  const tab = (value, label) => <button type="button" aria-pressed={mode === value} onClick={() => setMode(value)} className={`min-h-11 flex-1 rounded-xl px-3 text-sm font-bold ${mode === value ? 'bg-white text-slate-800 shadow' : 'text-slate-500'}`}>{label}</button>
  return <Card className="space-y-4">
    <input aria-label="Take a photo" ref={camera} type="file" accept={IMAGE_TYPES.join(',')} capture="environment" onChange={pickFile} disabled={busy} className="hidden" />
    <input aria-label="Choose a photo" ref={library} multiple type="file" accept={IMAGE_TYPES.join(',')} onChange={pickFile} disabled={busy} className="hidden" />
    <div onDragOver={event => { event.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={event => { event.preventDefault(); setDragging(false); add(event.dataTransfer?.files || []) }} className={`rounded-3xl ${dragging ? 'bg-brand-50 ring-2 ring-brand-400' : ''}`}>
      {previews.length > 0 && <div className={`mb-3 grid gap-2 ${previews.length === 1 ? '' : 'grid-cols-4 sm:grid-cols-6'}`}>
        {previews.map((url, index) => <div key={url} className="relative overflow-hidden rounded-2xl bg-slate-50">
          <img src={url} alt={`Selected photo ${index + 1}, not shared yet`} className={previews.length === 1 ? 'max-h-72 w-full object-contain' : 'aspect-square w-full object-cover'} />
          <button type="button" disabled={busy} aria-label={`Remove selected photo ${index + 1}`} onClick={() => setFiles(current => current.filter((_, i) => i !== index))} className="absolute right-1 top-1 rounded-full bg-black/60 p-2 text-white"><X size={14} /></button>
        </div>)}
      </div>}
      {files.length < MAX_AT_ONCE && <div className="grid grid-cols-2 gap-3">
        <button type="button" disabled={busy} onClick={() => camera.current?.click()} className="flex min-h-20 flex-col items-center justify-center gap-1 rounded-3xl bg-brand-600 text-white"><Camera size={24} /><span className="text-sm font-bold">Take photo</span></button>
        <button type="button" disabled={busy} onClick={() => library.current?.click()} className="flex min-h-20 flex-col items-center justify-center gap-1 rounded-3xl border-2 border-dashed border-slate-200 bg-white text-slate-500"><ImagePlus size={24} /><span className="text-sm font-bold">{files.length ? 'Add more' : 'Choose photos'}</span></button>
      </div>}
      <p className="mt-2 hidden text-center text-xs text-slate-400 sm:block">You can also drag photos here.</p>
    </div>
    <fieldset disabled={busy}>
      <legend className="mb-2 text-sm font-bold text-slate-600">Who is in {files.length > 1 ? 'these photos' : 'this photo'}?</legend>
      <div className="mb-3 flex gap-1 rounded-2xl bg-slate-100 p-1">{tab('children', 'Choose children')}{tab('class', 'Whole class')}</div>
      {mode === 'children' ? <div className="flex flex-wrap gap-2">
        {childrenList.map(child => { const on = picked.includes(child.id); return <button type="button" key={child.id} aria-pressed={on} onClick={() => setPicked(current => on ? current.filter(id => id !== child.id) : [...current, child.id])} className={`inline-flex min-h-11 items-center gap-2 rounded-full border-2 px-3 text-sm font-bold ${on ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-line bg-white text-slate-600'}`}><span aria-hidden="true">{on ? <Check size={16} /> : child.emoji}</span>{child.first || child.name}</button> })}
        {!childrenList.length && <p className="text-sm text-slate-500">Enrol a child first.</p>}
      </div> : <label className="block text-sm font-semibold text-slate-600">Share with this class
        <select className="input mt-2" value={room} onChange={event => setRoom(event.target.value)}><option value="">Select class…</option>{rooms.map(name => <option key={name}>{name}</option>)}</select>
        {!rooms.length && <span className="mt-2 block text-xs text-slate-500">Assign an enrolled child to a class first, or choose children.</span>}
      </label>}
      <p className="mt-2 text-xs text-slate-500">{mode === 'class' ? (rooms.includes(room) ? `Every family with a child in ${room} will see it.` : 'Every family in the class will see it.') : chosen.length ? `Only ${list(chosen.map(child => child.first || child.name))}’s ${chosen.length === 1 ? 'family' : 'families'} will see it.` : 'Only the families of the children you pick will see it.'}</p>
    </fieldset>
    <label className="block text-sm font-bold text-slate-600">Add a note (optional)
      <textarea rows={2} maxLength={5000} disabled={busy} className="input mt-1" placeholder="What was happening?" value={caption} onChange={event => setCaption(event.target.value)} />
    </label>
    {error && <p role="alert" className="rounded-2xl bg-coral-50 p-3 text-sm text-coral-700">{error}</p>}
    {busy && files.length > 1 && <div role="progressbar" aria-valuemin={0} aria-valuemax={files.length} aria-valuenow={sent} className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-brand-500 transition-all" style={{ width: `${Math.max(6, sent / files.length * 100)}%` }} /></div>}
    <div className="flex gap-2">
      <button type="button" disabled={busy} onClick={() => { setFiles([]); setCaption(''); setPicked([]); setError(''); onDone() }} className="btn-ghost shrink-0">Discard draft</button>
      <button type="button" onClick={submit} disabled={busy || !ready} className="btn-primary flex-1 whitespace-nowrap">{busy ? <><Loader2 size={18} className="animate-spin" />{files.length > 1 ? `Sharing ${Math.min(sent + 1, files.length)} of ${files.length}…` : 'Sharing…'}</> : <><Camera size={16} />{files.length > 1 ? `Share ${files.length} photos` : 'Share photo'}</>}</button>
    </div>
  </Card>
}
