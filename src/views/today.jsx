import { errorText } from '../lib/errors.js'
import { useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { Users, LogIn, LogOut, CalendarDays, ClipboardList, Plus, MessageCircle, AlertTriangle, Download } from 'lucide-react'
import { api } from '../../convex/_generated/api'
import { useApp } from '../context/AppContext.jsx'
import { Card, SectionHeader, StatCard, Pill } from '../components/ui.jsx'
import { csvDownload, dayKey } from '../lib/careData.js'
import ClassSchedulePanel from '../components/ClassSchedulePanel.jsx'
import { BirthdayCard } from '../components/Birthdays.jsx'
import PhotoCoverage from '../components/photos/PhotoCoverage.jsx'

export function DirectorToday(){
  const {childrenList,roster,educators,conversations,invoices,facility,viewer,setView,openAccount,setAttendance}=useApp()
  const setChildStatus=useMutation(api.roster.setChildStatus)
  const members=useQuery(api.users.listMembers,facility&&!facility.isDemo&&viewer?.role==='admin'?{}:'skip')
  const events=useQuery(api.calendar.list,{})
  const incidents=useQuery(api.incidents.list,{limit:100})
  const notifications=useQuery(api.notifications.list,facility&&!facility.isDemo?{}:'skip')
  const [busy,setBusy]=useState(null),[error,setError]=useState('')
  const today=dayKey(Date.now(),facility?.timezone),present=roster.filter(r=>['checked-in','napping'].includes(r.status))
  const dateLabel=new Date(today+'T12:00:00Z').toLocaleDateString('en-CA',{weekday:'long',month:'long',day:'numeric',timeZone:'UTC'})
  const closures=(events||[]).filter(e=>e.startDate<=today&&e.endDate>=today&&e.kind!=='event')
  const unlinked=childrenList.filter(c=>!c.parentUserId&&!c.guardianUserIds?.length)
  const waitingParents=(members||[]).filter(m=>m.role==='parent'&&!m.children?.length&&m.accessStatus!=='suspended')
  const unread=conversations.reduce((n,c)=>n+c.unread,0)
  const pendingIncidents=(incidents||[]).filter(i=>i.status==='draft'||!i.acknowledgements?.length)
  const failed=(notifications||[]).filter(n=>n.status==='failed')
  const action=async(row,status)=>{setBusy(row.id);setError('');try{await setChildStatus({childId:row.childId,status})}catch(e){setError(errorText(e,'Attendance was not saved. Please retry.'))}finally{setBusy(null)}}
  return <div className="space-y-5"><SectionHeader eyebrow={dateLabel} title={`Good to see you, ${(viewer?.name||'there').split(' ')[0]}`} subtitle={`${facility?.name||'Your daycare'} · Today’s overview`} action={<button className="btn-primary" onClick={()=>setView('families')}><Plus size={16}/>Manage families</button>}/>
    {(!childrenList.length||unlinked.length||waitingParents.length||educators.some(e=>!e.userId))>0&&<Card className="border-brand-100 bg-brand-50/40"><h2 className="text-2xl">Finish setting up your daycare</h2><p className="mt-2 text-sm text-slate-600">Your workspace is ready for testing. Complete these steps so families see the right child and educators can sign in.</p><div className="mt-4 flex flex-wrap gap-2">{!childrenList.length&&<button className="btn-primary" onClick={()=>openAccount('children:add')}>1. Enrol your first child</button>}{(unlinked.length>0||waitingParents.length>0)&&<button className="btn-ghost" onClick={()=>setView('families')}>Link guardians · {unlinked.length} children / {waitingParents.length} waiting accounts</button>}{educators.some(e=>!e.userId)&&<button className="btn-ghost" onClick={()=>setView('staff')}>Activate educator logins</button>}<button className="btn-ghost" onClick={()=>setView('calendar')}>Check closures & attendance days</button></div></Card>}
    {closures.length>0&&<Card className="border-amber-200 bg-amber-50"><h3 className="flex items-center gap-2 text-xl"><CalendarDays size={20}/>Closure today</h3>{closures.map(e=><p key={e.id} className="mt-2 text-sm">{e.title} · {e.room||'All rooms'}{e.description?' — '+e.description:''}</p>)}</Card>}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><StatCard icon={Users} label="Active enrolments" value={childrenList.length} gradient="from-brand-400 to-brand-600"/><StatCard icon={LogIn} label="Checked in now" value={present.length} gradient="from-mint-400 to-mint-500"/><StatCard icon={Users} label="Educators clocked in" value={educators.filter(e=>e.status==='in').length} gradient="from-grape-400 to-grape-600"/><StatCard icon={MessageCircle} label="Unread messages" value={unread} gradient="from-coral-400 to-coral-500"/></div>
    <div className="flex flex-wrap gap-2"><button className="btn-primary" onClick={()=>setView('attendance')}><LogIn size={16}/>Attendance desk</button><button className="btn-ghost" onClick={()=>setView('log')}><ClipboardList size={16}/>Log care activity</button><button className="btn-ghost" onClick={()=>setView('incidents')}><AlertTriangle size={16}/>Incident reports</button><button className="btn-ghost" onClick={()=>setView('calendar')}><CalendarDays size={16}/>Add event</button><button className="btn-ghost" onClick={()=>setView('curriculum')}>Plan & share learning</button></div>
    <PhotoCoverage />
    <ClassSchedulePanel />
    <BirthdayCard />
    <SummaryNudge />
    {(pendingIncidents.length>0||failed.length>0||invoices.some(i=>i.status==='processing'))&&<Card><h3 className="text-xl">Needs attention</h3><div className="mt-3 flex flex-wrap gap-2">{pendingIncidents.length>0&&<button className="btn-ghost" onClick={()=>setView('incidents')}>{pendingIncidents.length} reports to review / follow up</button>}{failed.length>0&&<button className="btn-ghost" onClick={()=>setView('alerts')}>{failed.length} failed owner emails</button>}{invoices.some(i=>i.status==='processing')&&<button className="btn-ghost" onClick={()=>setView('invoices')}>Confirm received e-Transfers</button>}</div></Card>}
    <Card><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h3 className="text-2xl">Attendance at a glance</h3><button className="btn-ghost" onClick={()=>setView('attendance')}>Full attendance</button></div>{error&&<p role="alert" className="mb-3 text-sm text-coral-600">{error}</p>}{!roster.length?<p className="text-sm text-slate-500">Enrol a child to start recording attendance.</p>:<div className="divide-y divide-line">{roster.slice(0,12).map(row=><div key={row.id} className="flex flex-wrap items-center gap-3 py-3"><div className="min-w-0 flex-1"><strong className="break-words">{row.name}</strong><p className="text-xs text-slate-500">{row.status==='napping'?'Napping':row.status==='checked-in'?'Checked in':row.status==='absent'?'Marked absent':'Not checked in'}{row.time&&row.time!=='—'?' · '+row.time:''}</p></div><button disabled={busy===row.id} className="btn-ghost" onClick={()=>action(row,['checked-in','napping'].includes(row.status)?'checked-out':'checked-in')}>{busy===row.id?'Saving…':['checked-in','napping'].includes(row.status)?<><LogOut size={15}/>Check out</>:<><LogIn size={15}/>Check in</>}</button></div>)}</div>}</Card>
  </div>
}

export function GuardianManager({child}){
  const {facility,pushToast}=useApp()
  const members=useQuery(api.users.listMembers,facility&&!facility.isDemo?{}:'skip')
  const link=useMutation(api.users.linkGuardianByEmail),unlink=useMutation(api.users.unlinkGuardian)
  const [email,setEmail]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[removing,setRemoving]=useState(null)
  const guardians=(members||[]).filter(m=>m.role==='parent'&&m.children?.some(c=>c.id===child.id))
  if(facility?.isDemo)return null
  const perform=async fn=>{setBusy(true);setError('');try{await fn()}catch(e){setError(errorText(e,'Could not update guardians.'))}finally{setBusy(false)}}
  return <Card><h3 className="text-2xl">Guardian access</h3><p className="mt-2 text-sm text-slate-500">Link an existing parent account or invite an additional guardian from Account. Each guardian has their own sign-in.</p>{error&&<p role="alert" className="mt-3 text-sm text-coral-600">{error}</p>}{guardians.map(m=><div key={m.id} className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl border border-line p-3"><div className="min-w-0 flex-1"><p className="font-bold">{m.name}</p><p className="break-all text-xs text-slate-500">{m.email}</p></div><Pill>{m.accessStatus==='suspended'?'Suspended':'Linked'}</Pill><button className="btn-ghost text-coral-600" disabled={busy} onClick={()=>setRemoving(m)}>Unlink from child</button></div>)}{!guardians.length&&<p className="mt-3 text-sm text-slate-500">No parent account is linked yet.</p>}<form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();perform(async()=>{await link({childId:child.id,email});setEmail('');pushToast('Guardian linked to this child.')})}}><label className="min-w-0 flex-1 text-sm font-bold">Existing parent’s email<input type="email" required autoComplete="email" className="input mt-1" value={email} onChange={e=>setEmail(e.target.value)} placeholder="parent@email.com"/></label><button className="btn-primary" disabled={busy||!email.trim()}>Link guardian</button></form>{removing&&<div className="mt-4 rounded-2xl bg-coral-50 p-4"><p className="text-sm">Remove {removing.name}’s access to {child.first}’s records? Their account and past records remain. Other linked children are unaffected.</p><div className="mt-3 flex gap-2"><button className="btn-primary" disabled={busy} onClick={()=>perform(async()=>{await unlink({childId:child.id,userId:removing.id});setRemoving(null);pushToast('Guardian unlinked.')})}>Confirm unlink</button><button className="btn-ghost" disabled={busy} onClick={()=>setRemoving(null)}>Cancel</button></div></div>}</Card>
}

export function WorkingReports(){
  const {facility}=useApp()
  const [startDate,setStart]=useState(()=>dayKey()),[endDate,setEnd]=useState(()=>dayKey())
  const report=useQuery(api.reports.snapshot,{startDate,endDate})
  const exportFile=(key)=>{const data=report?.exports[key];if(data)csvDownload(`mitten-${key}-${startDate}-${endDate}.csv`,data.headers,data.rows)}
  return <div className="space-y-5"><SectionHeader title="Reports & exports" subtitle={`Download records from ${facility?.name||'your daycare'}. Exports contain private daycare information; store them securely.`}/><div className="flex flex-wrap gap-3"><label className="text-sm font-bold">From<input type="date" className="input mt-1" value={startDate} max={endDate} onChange={e=>setStart(e.target.value)}/></label><label className="text-sm font-bold">Through<input type="date" className="input mt-1" value={endDate} min={startDate} onChange={e=>setEnd(e.target.value)}/></label></div><p className="text-sm text-slate-500">Attendance and care logs use the selected dates. Enrolment, team, invoice and calendar exports reflect current stored records.</p>{!report?<p>Preparing records…</p>:report.error?<Card><p role="alert">{report.error}</p></Card>:<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(report.exports).map(([key,data])=><Card key={key}><h3 className="text-xl">{data.title}</h3><p className="mt-2 text-sm text-slate-500">{data.rows.length} records{data.limitNote?' · '+data.limitNote:''}</p><button className="btn-primary mt-4" onClick={()=>exportFile(key)} disabled={!data.rows.length}><Download size={16}/>Download CSV</button></Card>)}</div>}</div>
}

// Meals, naps and photos only reach parents by email once the director switches
// the end-of-day summary on, so say so where the director will see it.
function SummaryNudge(){
  const {facility,childrenList,pushToast}=useApp()
  const setDailySummary=useMutation(api.preferences.setDailySummary)
  const [busy,setBusy]=useState(false),[later,setLater]=useState(()=>{try{return localStorage.getItem('mitten-summary-later')==='1'}catch{return false}})
  if(!facility||facility.isDemo||facility.dailySummaryEmail||later||!childrenList.length) return null
  const turnOn=async()=>{setBusy(true);try{await setDailySummary({enabled:true});pushToast('End-of-day summary is on. Parents get it around 4 p.m.',{emoji:'📬',tone:'mint'})}catch(e){pushToast(errorText(e,'Could not turn it on. Try again from Me.'),{emoji:'⚠️',tone:'coral'})}finally{setBusy(false)}}
  return <Card className="border-brand-100 bg-brand-50/40"><h3 className="text-xl">Send parents an end-of-day summary?</h3><p className="mt-1 text-sm text-slate-600">One email around 4 p.m. with their child’s meals, naps and new photos. You can switch it off any time under Me.</p><div className="mt-3 flex flex-wrap gap-2"><button className="btn-primary" disabled={busy} onClick={turnOn}>{busy?'Turning on…':'Turn it on'}</button><button className="btn-ghost" onClick={()=>{try{localStorage.setItem('mitten-summary-later','1')}catch{}setLater(true)}}>Not now</button></div></Card>
}
