import { errorText } from '../lib/errors.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { CalendarDays, Plus, Pencil, Trash2, Save, X, Clock, MapPin, BellRing, PartyPopper, Ban, Gift, CalendarPlus, Loader2 } from 'lucide-react'
import { api } from '../../convex/_generated/api'
import { useApp } from '../context/AppContext.jsx'
import { Card, SectionHeader, Pill } from '../components/ui.jsx'
import { dayKey } from '../lib/careData.js'

export function localDateLabel(date) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' })
}
const longDate = date => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })
export const clock = value => { if (!value) return ''; const [h, m] = value.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'a.m.' : 'p.m.'}` }
export const timeRange = event => event.startTime ? `${clock(event.startTime)}${event.endTime ? ` to ${clock(event.endTime)}` : ''}` : ''
const REMIND = [[7, 'One week before'], [1, 'The day before'], [0, 'The morning of']]
const remindLabel = days => REMIND.find(([n]) => n === days)?.[1] || `${days} days before`

// A calendar file so a parent can put the event in their own phone calendar.
function downloadIcs(event) {
  const compact = date => date.replace(/-/g, '')
  const stamp = (date, time) => `${compact(date)}T${(time || '000000').replace(':', '')}${time ? '00' : ''}`
  const end = new Date(`${event.endDate}T12:00:00Z`); end.setUTCDate(end.getUTCDate() + 1)
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Mitten//Family calendar//EN', 'BEGIN:VEVENT', `UID:${event.id}@mitten.care`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
    ...(event.startTime ? [`DTSTART:${stamp(event.startDate, event.startTime)}`, `DTEND:${stamp(event.endDate, event.endTime || event.startTime)}`] : [`DTSTART;VALUE=DATE:${compact(event.startDate)}`, `DTEND;VALUE=DATE:${compact(end.toISOString().slice(0, 10))}`]),
    `SUMMARY:${event.title.replace(/[\r\n,;]/g, ' ')}`, ...(event.description ? [`DESCRIPTION:${event.description.replace(/[\r\n]+/g, ' ').replace(/[,;]/g, ' ')}`] : []), 'END:VEVENT', 'END:VCALENDAR']
  const url = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/calendar' }))
  const link = document.createElement('a'); link.href = url; link.download = `${event.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'event'}.ics`; link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

const KIND = {
  event: { label: 'Event', note: 'Daycare is open', icon: PartyPopper, badge: 'bg-brand-100 text-brand-700', ring: 'border-brand-200' },
  closure: { label: 'Closed', note: 'Daycare is closed', icon: Ban, badge: 'bg-coral-100 text-coral-700', ring: 'border-coral-200' },
  holiday: { label: 'Holiday', note: 'Closed for the holiday', icon: Gift, badge: 'bg-coral-100 text-coral-700', ring: 'border-coral-200' },
}

export function CalendarEntry({ event, actions, exportable = false }) {
  const kind = KIND[event.kind] || KIND.event, closed = event.kind !== 'event', times = timeRange(event)
  return <Card className={closed ? 'border-coral-200 bg-coral-50/40' : ''}>
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center gap-2"><Pill className={kind.badge}>{closed ? 'Closed · do not attend' : 'Event'}</Pill>{event.remindDaysBefore?.length > 0 && <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500"><BellRing size={13}/>Reminders on</span>}</div>
        <h3 className="break-words text-xl text-slate-800">{event.title}</h3>
        <p className="mt-1 text-sm font-bold text-slate-700">{localDateLabel(event.startDate)}{event.endDate !== event.startDate ? ` – ${localDateLabel(event.endDate)}` : ''}</p>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-slate-500">{times && <span className="inline-flex items-center gap-1"><Clock size={13}/>{times}</span>}<span className="inline-flex items-center gap-1"><MapPin size={13}/>{event.room || 'All rooms'}</span></p>
      </div>{actions}
    </div>
    {event.description && <p className="mt-3 whitespace-pre-wrap break-words text-sm text-slate-600">{event.description}</p>}
    {exportable && !closed && <button className="btn-ghost mt-3 !min-h-10 !px-3 text-sm" onClick={() => downloadIcs(event)}><CalendarPlus size={16}/>Add to my calendar</button>}
  </Card>
}

export function MonthCalendar({ events = [], attendanceDays, onSelect, dayAction }) {
  const { facility } = useApp()
  const today = dayKey(Date.now(), facility?.timezone)
  const [month, setMonth] = useState(today.slice(0, 7)), [selected, setSelected] = useState(today)
  const first = new Date(month + '-01T12:00:00Z')
  const length = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  const offset = (first.getUTCDay() + 6) % 7
  const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  const changeMonth = step => { const date = new Date(first); date.setUTCMonth(date.getUTCMonth() + step); setMonth(date.toISOString().slice(0, 7)) }
  const pick = date => { setSelected(date); onSelect?.(date) }
  const selectedEvents = events.filter(event => event.startDate <= selected && event.endDate >= selected)
  return <Card>
    <div className="mb-4 flex items-center justify-between gap-2">
      <button className="btn-ghost !px-3" aria-label="Previous month" onClick={() => changeMonth(-1)}>←</button>
      <h3 className="text-center text-xl">{first.toLocaleDateString('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h3>
      <button className="btn-ghost !px-3" aria-label="Next month" onClick={() => changeMonth(1)}>→</button>
    </div>
    <div className="grid grid-cols-7 gap-1 text-center">
      {labels.map(label => <span key={label} className="pb-2 text-[11px] font-bold text-slate-500">{label}</span>)}
      {Array.from({ length: offset }, (_, index) => <span key={'empty' + index} />)}
      {Array.from({ length }, (_, index) => {
        const date = month + '-' + String(index + 1).padStart(2, '0'), matches = events.filter(event => event.startDate <= date && event.endDate >= date)
        const closed = matches.some(event => event.kind !== 'event'), hasEvent = matches.some(event => event.kind === 'event'), regular = attendanceDays?.includes(labels[(offset + index) % 7])
        return <button key={date} aria-label={`${date}${closed ? ', closure' : ''}${regular ? ', regular attendance day' : ''}${matches.length ? ', ' + matches.map(e => e.title).join(', ') : ''}`} aria-pressed={date === selected} onClick={() => pick(date)}
          className={`flex min-h-[54px] min-w-0 flex-col items-center justify-center rounded-xl border px-0.5 py-2 text-sm transition ${date === selected ? 'ring-2 ring-brand-500' : ''} ${closed ? 'border-coral-200 bg-coral-50 text-coral-700' : hasEvent ? 'border-brand-200 bg-brand-50 text-brand-800' : regular ? 'border-mint-200 bg-mint-50 text-mint-800' : 'border-line bg-white text-slate-600'}`}>
          <strong className={date === today ? 'underline underline-offset-4' : ''}>{index + 1}</strong>
          {closed ? <span className="text-[9px] font-bold">Closed</span> : hasEvent ? <span className="text-[9px] font-bold text-brand-600">{matches.length > 1 ? `${matches.length} events` : 'Event'}</span> : regular ? <span aria-hidden="true" className="mt-1 h-1.5 w-1.5 rounded-full bg-mint-500" /> : null}
        </button>
      })}
    </div>
    <p className="mt-3 text-xs text-slate-500">Red: closure · Blue: event{attendanceDays ? ' · Green: regular attendance' : ''}. Select a day for details.</p>
    <div className="mt-4 border-t border-line pt-4">
      <h4 className="font-bold">{longDate(selected)}</h4>
      {selectedEvents.length ? selectedEvents.map(event => <div key={event.id} className="mt-2 text-sm"><strong>{event.kind === 'event' ? 'Event: ' : 'Closed: '}{event.title}</strong>{timeRange(event) && <span> · {timeRange(event)}</span>}{event.room && <span> · {event.room}</span>}{event.description && <p className="mt-1 whitespace-pre-wrap text-slate-500">{event.description}</p>}</div>)
        : <p className="mt-2 text-sm text-slate-500">{dayAction ? 'Nothing planned for this day yet.' : 'No event or closure has been posted for this day. Follow your child’s regular attendance agreement.'}</p>}
      {dayAction?.(selected)}
    </div>
  </Card>
}

const blank = (date = '') => ({ title: '', startDate: date, endDate: '', kind: 'event', description: '', room: '', startTime: '', endTime: '', remindDaysBefore: [], notify: true, multiDay: false })

function EventEditor({ form, setForm, rooms, busy, error, onSave, onClose, onDelete }) {
  const first = useRef(null)
  // Focus the name once, when the editor opens. This must not depend on onClose
  // (a new function on every keystroke), or typing anywhere jumps back to Name.
  useEffect(() => { first.current?.focus({ preventScroll: true }) }, [])
  const opened = useRef(form)
  const close = () => {
    if (JSON.stringify(form) !== JSON.stringify(opened.current) && !window.confirm('Discard what you typed?')) return
    onClose()
  }
  const closeRef = useRef(close)
  closeRef.current = close
  useEffect(() => { const onKey = e => { if (e.key === 'Escape') closeRef.current() }; window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey) }, [])
  const set = key => e => setForm({ ...form, [key]: e.target.value })
  const isEvent = form.kind === 'event', editing = !!form.id
  const toggleRemind = days => setForm({ ...form, remindDaysBefore: form.remindDaysBefore.includes(days) ? form.remindDaysBefore.filter(n => n !== days) : [...form.remindDaysBefore, days] })
  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-0 sm:items-center sm:p-6" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
    <form role="dialog" aria-modal="true" aria-labelledby="event-editor-title" onSubmit={onSave} className="max-h-[94dvh] w-full max-w-xl space-y-4 overflow-y-auto rounded-t-3xl bg-white p-5 shadow-playful sm:rounded-3xl">
      <div className="flex items-center justify-between"><h2 id="event-editor-title" className="text-2xl">{editing ? 'Edit calendar entry' : 'Add to the calendar'}</h2><button type="button" onClick={close} aria-label="Close" className="rounded-full p-2 text-slate-500 hover:bg-slate-100"><X size={20} /></button></div>
      <fieldset>
        <legend className="mb-2 text-sm font-bold">What is it?</legend>
        <div className="grid grid-cols-3 gap-2" role="radiogroup">
          {Object.entries(KIND).map(([value, kind]) => <button type="button" role="radio" aria-checked={form.kind === value} key={value} onClick={() => setForm({ ...form, kind: value, ...(value !== 'event' ? { startTime: '', endTime: '', remindDaysBefore: [] } : {}) })} className={`min-h-20 rounded-2xl border-2 px-2 py-3 text-center transition ${form.kind === value ? 'border-brand-500 bg-brand-50' : 'border-line hover:border-brand-200'}`}><kind.icon size={20} className="mx-auto text-brand-600" /><strong className="mt-1 block text-sm">{kind.label}</strong><span className="block text-[11px] leading-tight text-slate-500">{kind.note}</span></button>)}
        </div>
      </fieldset>
      <label className="block text-sm font-bold">Name<input ref={first} className="input mt-1" required maxLength={160} value={form.title} onChange={set('title')} placeholder={isEvent ? 'e.g. Christmas party' : 'e.g. Christmas Day'} /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-bold">{form.multiDay ? 'First day' : 'Date'}<input className="input mt-1" type="date" required value={form.startDate} onChange={e => setForm({ ...form, startDate: e.target.value, endDate: form.multiDay && form.endDate && form.endDate < e.target.value ? e.target.value : form.endDate })} /></label>
        {form.multiDay ? <label className="block text-sm font-bold">Last day<input className="input mt-1" type="date" min={form.startDate} required value={form.endDate} onChange={set('endDate')} /></label>
          : <div className="flex items-end"><button type="button" className="btn-ghost !min-h-11" onClick={() => setForm({ ...form, multiDay: true, endDate: form.startDate })}>Lasts more than one day</button></div>}
      </div>
      {form.multiDay && <button type="button" className="text-sm font-bold text-brand-700" onClick={() => setForm({ ...form, multiDay: false, endDate: '' })}>Make it a single day</button>}
      {isEvent && <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-bold">Starts at <span className="font-medium text-slate-400">(optional)</span><input className="input mt-1" type="time" value={form.startTime} onChange={set('startTime')} /></label>
        <label className="block text-sm font-bold">Ends at <span className="font-medium text-slate-400">(optional)</span><input className="input mt-1" type="time" min={form.startTime || undefined} disabled={!form.startTime} value={form.endTime} onChange={set('endTime')} /></label>
      </div>}
      <label className="block text-sm font-bold">Who is it for?<select className="input mt-1" value={form.room} onChange={set('room')}><option value="">Everyone (all rooms)</option>{rooms.map(room => <option key={room} value={room}>{room} only</option>)}</select></label>
      <label className="block text-sm font-bold">Details for parents <span className="font-medium text-slate-400">(optional)</span><textarea className="input mt-1" rows={3} maxLength={5000} value={form.description} onChange={set('description')} placeholder={isEvent ? 'What to bring, where to meet, anything families should know' : 'Anything families should know'} /></label>
      <fieldset className="rounded-2xl bg-slate-50 p-4">
        <legend className="px-1 text-sm font-bold">Tell families</legend>
        <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5" checked={form.notify} onChange={e => setForm({ ...form, notify: e.target.checked })} />{editing ? 'Let families know about this change' : 'Notify families now'} <span className="text-slate-500">(in the app, and email if they have it on)</span></label>
        {isEvent && <div className="mt-2"><p className="text-sm font-semibold">Also remind them</p><div className="mt-2 flex flex-wrap gap-2">{REMIND.map(([days, label]) => <button type="button" key={days} aria-pressed={form.remindDaysBefore.includes(days)} onClick={() => toggleRemind(days)} className={`min-h-10 rounded-full px-4 text-sm font-semibold ${form.remindDaysBefore.includes(days) ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 ring-1 ring-line'}`}>{label}</button>)}</div></div>}
      </fieldset>
      {error && <p role="alert" className="rounded-2xl bg-coral-400/15 px-4 py-3 text-sm font-semibold text-coral-600">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={busy}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}{busy ? 'Saving…' : editing ? 'Save changes' : 'Add to calendar'}</button>
        <button type="button" className="btn-ghost" onClick={close}>Cancel</button>
        {editing && <button type="button" className="btn-ghost ml-auto text-coral-600" onClick={onDelete}><Trash2 size={16} />Delete</button>}
      </div>
    </form>
  </div>
}

export function DirectorCalendar() {
  const events = useQuery(api.calendar.list, {})
  const save = useMutation(api.calendar.save), remove = useMutation(api.calendar.remove)
  const { pushToast, facility, childrenList } = useApp()
  const [form, setForm] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [showPast, setShowPast] = useState(false)
  const today = dayKey(Date.now(), facility?.timezone)
  const rooms = useMemo(() => [...new Set((childrenList || []).map(c => c.room).filter(room => room && room !== 'Unassigned' && room !== 'All rooms'))].sort(), [childrenList])
  const open = (date = today, existing = null) => { setError(''); setForm(existing ? { ...blank(), ...existing, room: existing.room || '', startTime: existing.startTime || '', endTime: existing.endTime || '', remindDaysBefore: existing.remindDaysBefore || [], multiDay: existing.endDate !== existing.startDate, endDate: existing.endDate !== existing.startDate ? existing.endDate : '', notify: false } : blank(date)) }
  const submit = async e => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      await save({ ...(form.id ? { id: form.id } : {}), title: form.title, startDate: form.startDate, endDate: form.multiDay && form.endDate ? form.endDate : form.startDate, kind: form.kind, description: form.description, room: form.room || undefined,
        ...(form.kind === 'event' && form.startTime ? { startTime: form.startTime, ...(form.endTime ? { endTime: form.endTime } : {}) } : {}), ...(form.kind === 'event' && form.remindDaysBefore.length ? { remindDaysBefore: form.remindDaysBefore } : {}), notify: form.notify })
      pushToast(`${form.id ? 'Saved' : 'Added'} “${form.title.trim()}”${form.notify ? '. Families were told.' : '.'}`, { emoji: '📅', tone: 'mint' }); setForm(null)
    } catch (err) { setError(errorText(err, 'Could not save this. Your details are still here.')) } finally { setBusy(false) }
  }
  const erase = async event => {
    if (!window.confirm(`Remove “${event.title}” from the family calendar?`)) return
    try { await remove({ id: event.id }); setForm(null); pushToast('Removed from the calendar', { emoji: '📅' }) } catch (err) { setError(errorText(err, 'Could not remove this entry.')) }
  }
  const visible = (events || []).filter(e => showPast || e.endDate >= today)
  const months = useMemo(() => { const map = new Map(); for (const e of visible) { const key = e.startDate.slice(0, 7); map.set(key, [...(map.get(key) || []), e]) } return [...map.entries()] }, [visible])
  return <div className="space-y-5">
    <SectionHeader eyebrow="Calendar" title="Calendar" subtitle="Add parties, picture days and closures. Families see them in their app, and can be reminded." action={<button onClick={() => open()} className="btn-primary"><Plus size={16} /> Add event</button>} />
    {error && !form && <p role="alert" className="rounded-xl bg-coral-50 p-3 text-sm text-coral-700">{error}</p>}
    {events && <MonthCalendar events={events} dayAction={date => <button className="btn-primary mt-3 w-full sm:w-auto" onClick={() => open(date)}><Plus size={16} />Add event on {new Date(`${date}T12:00:00Z`).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', timeZone: 'UTC' })}</button>} />}
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-2xl">Coming up</h2><label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" className="h-4 w-4" checked={showPast} onChange={e => setShowPast(e.target.checked)} />Show past dates</label></div>
    {events === undefined ? <p className="text-sm text-slate-500">Loading calendar…</p> : !visible.length ? <Card><CalendarDays className="mb-2 text-brand-500" /><p className="text-sm text-slate-600">Nothing on the calendar yet. Add your first event, for example the Christmas party.</p><button className="btn-primary mt-3" onClick={() => open()}><Plus size={16} />Add event</button></Card>
      : months.map(([month, rows]) => <section key={month} aria-label={month} className="space-y-3"><h3 className="text-sm font-bold uppercase tracking-wide text-slate-500">{new Date(`${month}-01T12:00:00Z`).toLocaleDateString('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h3>
        {rows.map(event => <CalendarEntry key={event.id} event={event} actions={<div className="flex shrink-0 gap-1"><button aria-label={`Edit ${event.title}`} onClick={() => open(event.startDate, event)} className="btn-ghost !min-h-10 !px-3"><Pencil size={16} /><span className="hidden sm:inline">Edit</span></button><button aria-label={`Remove ${event.title}`} onClick={() => erase(event)} className="btn-ghost !min-h-10 !px-3 text-coral-600"><Trash2 size={16} /></button></div>} />)}</section>)}
    {form && <EventEditor form={form} setForm={setForm} rooms={rooms} busy={busy} error={error} onSave={submit} onClose={() => setForm(null)} onDelete={() => erase(form)} />}
  </div>
}
