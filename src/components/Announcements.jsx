import { useEffect, useMemo, useState } from 'react'
import { useMutation } from 'convex/react'
import { Megaphone, Send, Trash2, Loader2, Search, X } from 'lucide-react'
import { api } from '../../convex/_generated/api'
import { useApp } from '../context/AppContext.jsx'
import { Card } from './ui.jsx'

const AUDIENCES = [
  ['everyone', 'Everyone', 'Families and educators'],
  ['families', 'All families', 'Every enrolled family'],
  ['staff', 'Educators', 'Your team only'],
  ['selected', 'Specific families', 'Choose who gets it'],
]
const audienceLabel = (value, names) => value === 'families' ? 'All families' : value === 'staff' ? 'Educators' : value === 'selected' ? (names?.length ? `To ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3}` : ''}` : 'Chosen families') : 'Everyone'
const when = at => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const REASONS = {
  'smtp-sign-in-rejected': 'The Mitten email account refused to sign in. Mitten support has been asked to renew it.',
  'smtp-unreachable': 'The email service could not be reached.',
  'not-configured': 'Email sending is not switched on yet.',
  'relay-unreachable': 'Mitten could not reach its email service.',
}
const reasonText = code => REASONS[code] || 'The email service did not accept these messages.'
const errorText = (error, fallback) => typeof error?.data === 'string' ? error.data : fallback

function FamilyPicker({ chosen, setChosen }) {
  const { childrenList } = useApp()
  const [query, setQuery] = useState('')
  const rooms = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const matches = childrenList.filter(c => !needle || `${c.name} ${c.parent || ''}`.toLowerCase().includes(needle))
    const map = new Map()
    for (const c of matches) { const room = c.room && c.room !== 'Unassigned' ? c.room : 'No room yet'; map.set(room, [...(map.get(room) || []), c]) }
    return [...map.entries()]
  }, [childrenList, query])
  const toggle = id => setChosen(chosen.includes(id) ? chosen.filter(x => x !== id) : [...chosen, id])
  const toggleRoom = kids => { const ids = kids.map(c => c.id); const all = ids.every(id => chosen.includes(id)); setChosen(all ? chosen.filter(id => !ids.includes(id)) : [...new Set([...chosen, ...ids])]) }
  const picked = childrenList.filter(c => chosen.includes(c.id))
  return <fieldset className="rounded-2xl border border-line bg-slate-50 p-3">
    <legend className="px-1 text-sm font-bold">Which families? <span className="font-medium text-slate-500">{picked.length ? `${picked.length} chosen` : 'Choose at least one'}</span></legend>
    {picked.length > 0 && <div className="mb-3 flex flex-wrap gap-2">{picked.map(c => <button type="button" key={c.id} onClick={() => toggle(c.id)} aria-label={`Remove ${c.name}`} className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-brand-600 px-3 text-sm font-semibold text-white"><span aria-hidden="true">{c.emoji}</span>{c.first || c.name}<X size={14}/></button>)}</div>}
    <label className="relative block"><span className="sr-only">Search children or parents</span><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input className="input !pl-9" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search by child or parent name"/></label>
    <div className="mt-3 max-h-64 space-y-3 overflow-y-auto pr-1">
      {rooms.map(([room, kids]) => <div key={room}>
        <div className="mb-1 flex items-center justify-between"><span className="text-xs font-bold uppercase tracking-wide text-slate-500">{room}</span><button type="button" className="text-xs font-bold text-brand-700" onClick={() => toggleRoom(kids)}>{kids.every(c => chosen.includes(c.id)) ? 'Clear room' : 'Select room'}</button></div>
        <ul className="space-y-1">{kids.map(c => <li key={c.id}><label className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-3 ${chosen.includes(c.id) ? 'bg-brand-50' : 'bg-white'}`}><input type="checkbox" className="h-5 w-5" checked={chosen.includes(c.id)} onChange={() => toggle(c.id)}/><span className="text-xl" aria-hidden="true">{c.emoji}</span><span className="min-w-0 flex-1"><strong className="block truncate text-sm">{c.name}</strong>{c.parent && <span className="block truncate text-xs text-slate-500">{c.parent}</span>}</span></label></li>)}</ul>
      </div>)}
      {!rooms.length && <p className="py-4 text-center text-sm text-slate-500">No children match “{query}”.</p>}
    </div>
  </fieldset>
}

function Composer() {
  const post = useMutation(api.announcements.post)
  const [title, setTitle] = useState(''), [body, setBody] = useState(''), [audience, setAudience] = useState('everyone'), [email, setEmail] = useState(true), [chosen, setChosen] = useState([])
  const [busy, setBusy] = useState(false), [status, setStatus] = useState(''), [error, setError] = useState('')
  const needsFamilies = audience === 'selected' && !chosen.length
  const submit = async e => {
    e.preventDefault()
    if (busy || !title.trim() || !body.trim() || needsFamilies) return
    setBusy(true); setError(''); setStatus('')
    try {
      const result = await post({ title: title.trim(), body: body.trim(), audience, email, ...(audience === 'selected' ? { childIds: chosen } : {}) })
      setTitle(''); setBody(''); if (audience === 'selected') setChosen([])
      setStatus(email ? (result.queued ? `Posted. Sending ${result.queued} email cop${result.queued === 1 ? 'y' : 'ies'}. Check the status under the announcement.` : 'Posted in the app. No family emails were needed.') : 'Posted in the app.')
    } catch (err) { setError(errorText(err, 'The announcement was not posted. Your text is still here; please retry.')) }
    finally { setBusy(false) }
  }
  return <form onSubmit={submit} className="mt-4 space-y-4 rounded-2xl border border-line bg-white p-4">
    <fieldset>
      <legend className="mb-2 text-sm font-bold">Send to</legend>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" role="radiogroup" aria-label="Who receives this announcement">
        {AUDIENCES.map(([value, label, hint]) => <button type="button" role="radio" aria-checked={audience === value} key={value} onClick={() => setAudience(value)} className={`min-h-16 rounded-2xl border-2 px-3 py-2 text-left transition ${audience === value ? 'border-brand-500 bg-brand-50' : 'border-line bg-white hover:border-brand-200'}`}><strong className="block text-sm">{label}</strong><span className="block text-xs text-slate-500">{hint}</span></button>)}
      </div>
    </fieldset>
    {audience === 'selected' && <FamilyPicker chosen={chosen} setChosen={setChosen} />}
    <label className="block text-sm font-bold">Title<input className="input mt-1" maxLength={120} value={title} onChange={e => setTitle(e.target.value)} placeholder={audience === 'selected' ? 'e.g. Reminder: picture day forms' : 'e.g. Pajama day this Friday'}/></label>
    <label className="block text-sm font-bold">Message<textarea className="input mt-1 min-h-28" maxLength={5000} value={body} onChange={e => setBody(e.target.value)} placeholder={audience === 'selected' ? 'Write your note for these families…' : 'Write your update…'}/></label>
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={email} onChange={e => setEmail(e.target.checked)}/>Also email a copy</label>
      <button type="submit" className="btn-primary ml-auto" disabled={busy || !title.trim() || !body.trim() || needsFamilies}>{busy ? <Loader2 size={16} className="animate-spin"/> : <Send size={16}/>}{audience === 'selected' ? `Send to ${chosen.length || ''} ${chosen.length === 1 ? 'family' : 'families'}`.replace('  ', ' ') : 'Post announcement'}</button>
    </div>
    {status && <p role="status" className="text-sm text-mint-600">{status}</p>}
    {error && <p role="alert" className="text-sm text-coral-600">{error}</p>}
  </form>
}

export default function Announcements() {
  const { announcements } = useApp()
  const markSeen = useMutation(api.announcements.markSeen)
  const remove = useMutation(api.announcements.remove)
  const retry = useMutation(api.announcements.retryFailed)
  const [retrying, setRetrying] = useState('')
  const [error, setError] = useState('')
  const unread = announcements?.unread || 0
  // Viewing the list clears the "new" count; the highlight stays until the next visit.
  useEffect(() => { if (unread > 0) markSeen({}).catch(() => {}) }, [unread, markSeen])
  if (!announcements || (!announcements.canPost && !announcements.items.length)) return null
  const del = async id => {
    if (!window.confirm('Delete this announcement for everyone?')) return
    setError('')
    try { await remove({ id }) } catch (err) { setError(errorText(err, 'Could not delete. Please retry.')) }
  }
  const resend = async id => {
    setError(''); setRetrying(id)
    try { await retry({ id }) } catch (err) { setError(errorText(err, 'Could not send again. Please retry.')) }
    finally { setRetrying('') }
  }
  return <Card>
    <h2 className="flex items-center gap-2 text-xl"><Megaphone size={20}/>Announcements</h2>
    <p className="text-sm text-slate-500">{announcements.canPost ? 'Post one update to everyone, or a note to just the families you choose.' : 'Updates from your daycare.'}</p>
    {announcements.canPost && <Composer/>}
    {error && <p role="alert" className="mt-3 text-sm text-coral-600">{error}</p>}
    <div className="mt-4 space-y-3">{announcements.items.map(item => <article key={item.id} className={`rounded-2xl p-4 ${item.isNew ? 'bg-brand-50' : 'bg-slate-50'}`}>
      <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="break-words text-base font-bold">{item.isNew && <span className="mr-2 rounded-full bg-coral-500 px-2 py-0.5 text-xs text-white">New</span>}{item.title}</h3>
        {announcements.canPost && <button className="btn-ghost !min-h-9 !px-3" aria-label={`Delete ${item.title}`} onClick={() => del(item.id)}><Trash2 size={15}/></button>}</div>
      <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">{item.body}</p>
      <p className="mt-2 text-xs text-slate-500">{item.authorName ? item.authorName + ' · ' : ''}{when(item.createdAt)}{announcements.canPost ? ` · ${audienceLabel(item.audience, item.childNames)}` : ''}</p>
      {announcements.canPost && item.emailed && item.delivery && <div role="status" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {item.delivery.sent > 0 && <span className="font-semibold text-mint-600">{item.delivery.sent} email{item.delivery.sent === 1 ? '' : 's'} delivered</span>}
        {item.delivery.waiting > 0 && <span className="text-slate-500">{item.delivery.waiting} on the way</span>}
        {item.delivery.failed > 0 && <><span className="font-semibold text-coral-600">{item.delivery.failed} did not go out. {reasonText(item.delivery.reason)}</span>
          <button className="btn-ghost !min-h-8 !px-3" disabled={retrying === item.id} onClick={() => resend(item.id)}>{retrying === item.id ? 'Sending…' : 'Send again'}</button></>}
        {!item.delivery.sent && !item.delivery.waiting && !item.delivery.failed && <span className="text-slate-500">No email copies were needed.</span>}
      </div>}
    </article>)}{!announcements.items.length && <p className="text-sm text-slate-500">No announcements yet.</p>}</div>
  </Card>
}

// Dashboard nudge for families and educators: newest unread announcement only.
export function AnnouncementBanner() {
  const { announcements, openAnnouncements } = useApp()
  const latest = announcements?.items?.find(item => item.isNew)
  if (!latest) return null
  return <Card className="border-brand-100 bg-brand-50/40">
    <h3 className="flex items-center gap-2 text-lg"><Megaphone size={18}/>{latest.title}</h3>
    <p className="mt-2 line-clamp-3 whitespace-pre-wrap break-words text-sm text-slate-700">{latest.body}</p>
    <button className="btn-ghost mt-3" onClick={openAnnouncements}>{announcements.unread > 1 ? `See all ${announcements.unread} new announcements` : 'Open announcements'}</button>
  </Card>
}
