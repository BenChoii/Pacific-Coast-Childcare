import { Cake, PartyPopper, CalendarPlus } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { Card } from './ui.jsx'
import { upcomingBirthdays, missingBirthdays, birthdayWhen, birthdayDate } from '../lib/birthdays.js'

const toneFor = birthday => birthday.today ? 'bg-coral-500 text-white' : birthday.daysUntil <= 7 ? 'bg-coral-400/15 text-coral-600' : 'bg-brand-50 text-brand-700'

// Director dashboard: who is turning what, soon. Also nudges for missing birthdays.
export function BirthdayCard() {
  const { childrenList, openAccount, setView } = useApp()
  const soon = upcomingBirthdays(childrenList, 60)
  const missing = missingBirthdays(childrenList)
  if (!childrenList.length) return null
  const today = soon.filter(child => child.birthday.today)
  return <Card>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-2xl"><Cake size={22} className="text-coral-500"/>Birthdays</h3>
      <button className="btn-ghost !min-h-9 !px-3 text-sm" onClick={() => setView('families')}>All children</button>
    </div>
    {today.length > 0 && <div role="status" className="mt-3 flex items-center gap-3 rounded-2xl bg-coral-500 px-4 py-3 text-white">
      <PartyPopper size={22} className="shrink-0"/><p className="text-sm font-bold">Happy birthday {today.map(child => child.first || child.name.split(' ')[0]).join(' and ')}! {today.length === 1 ? `Turning ${today[0].birthday.turning} today.` : ''}</p>
    </div>}
    {soon.length > 0 ? <ul className="mt-3 divide-y divide-line">
      {soon.slice(0, 5).map(child => <li key={child.id} className="flex items-center gap-3 py-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-xl" aria-hidden="true">{child.emoji}</span>
        <span className="min-w-0 flex-1"><strong className="block truncate text-sm">{child.name}</strong><span className="block text-xs text-slate-500">Turns {child.birthday.turning} · {birthdayDate(child.birthday)}</span></span>
        <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${toneFor(child.birthday)}`}>{birthdayWhen(child.birthday)}</span>
      </li>)}
    </ul> : <p className="mt-3 text-sm text-slate-500">{missing.length === childrenList.length ? 'Add each child’s date of birth and Mitten will keep their age up to date and remind you of birthdays.' : 'No birthdays in the next 60 days.'}</p>}
    {missing.length > 0 && missing.length < childrenList.length && <button className="mt-3 flex w-full items-center gap-2 rounded-2xl bg-slate-50 px-4 py-3 text-left text-sm text-slate-600 hover:bg-slate-100" onClick={() => setView('families')}>
      <CalendarPlus size={18} className="shrink-0 text-brand-600"/><span><strong>{missing.length} {missing.length === 1 ? 'child has' : 'children have'} no birthday yet.</strong> Add {missing.length === 1 ? 'it' : 'them'} so ages stay right.</span>
    </button>}
    {missing.length === childrenList.length && <button className="btn-ghost mt-3" onClick={() => setView('families')}>Add birthdays</button>}
  </Card>
}

// Family home: a small celebration for their own child.
export function ChildBirthdayBanner({ child }) {
  const next = child?.birthday && child.birthday.daysUntil <= 21 ? child : null
  if (!next) return null
  const { birthday } = next
  return <Card className={birthday.today ? 'border-coral-500 bg-coral-400/10' : 'border-brand-100 bg-brand-50/40'}>
    <div className="flex items-center gap-3">
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white text-2xl shadow-sm" aria-hidden="true">{birthday.today ? '🎉' : '🎂'}</span>
      <div className="min-w-0"><h3 className="text-xl">{birthday.today ? `Happy birthday, ${next.first || next.name.split(' ')[0]}!` : `${next.first || next.name.split(' ')[0]} turns ${birthday.turning} ${birthdayWhen(birthday)}`}</h3>
        <p className="text-sm text-slate-500">{birthday.today ? `Turning ${birthday.turning} today.` : `${birthdayDate(birthday)}. Tell the daycare if you’d like to share a treat.`}</p></div>
    </div>
  </Card>
}
