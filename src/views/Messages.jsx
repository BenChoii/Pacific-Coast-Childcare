import { useState, useRef, useEffect } from 'react'
import { Send, ArrowLeft, Loader2 } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { KnitEmpty } from '../components/ui.jsx'
import { ParentContact } from '../components/ParentContact.jsx'
import Announcements from '../components/Announcements.jsx'

// Unsent text survives switching pages or tabs; it is cleared once sent.
const keptDrafts = {}
const touchKeyboard = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches

export default function Messages() {
  const {conversations,sendMessage,markConversationRead,role,announcements,messagesTab,setMessagesTab,viewer}=useApp()
  const [activeId,setActiveId]=useState(null)
  const [drafts,setDraftState]=useState(()=>({...(keptDrafts[viewer?.id]||{})}))
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const threadRef=useRef(null)
  const setDrafts=update=>setDraftState(current=>{const next=update(current);keptDrafts[viewer?.id]=next;return next})
  const tab=messagesTab==='announcements'?'announcements':'messages'
  // A parent usually has exactly one thread, with the daycare: open it straight away.
  const only=role==='parent'&&conversations.length===1
  const open=activeId||only
  const active=conversations.find(c=>c.id===activeId) || conversations[0]
  const draft=drafts[active?.id] || ''
  const unreadMessages=conversations.reduce((n,c)=>n+c.unread,0)
  const unreadAnnouncements=announcements?.unread||0
  useEffect(()=>{
    if(tab!=='messages') return
    if(threadRef.current) threadRef.current.scrollTop=threadRef.current.scrollHeight
    if(active?.unread && (open || window.matchMedia('(min-width:1024px)').matches)) markConversationRead(active.id).catch(()=>setError('Could not update read status.'))
  },[tab,active?.id,active?.messages.length,active?.unread,open,markConversationRead])
  const send=async e=>{
    e?.preventDefault()
    if(!draft.trim() || !active || busy) return
    const id=active.id;const text=draft.trim();setBusy(true);setError('')
    try {await sendMessage(id,text);setDrafts(current=>({...current,[id]:current[id]?.trim()===text?'':current[id]}))}
    catch {setError('Message was not sent. Your draft is still here; please retry.')}
    finally {setBusy(false)}
  }
  const keyDown=e=>{
    // On a phone keyboard, Return starts a new line; the send button sends.
    if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&!touchKeyboard()){e.preventDefault();send()}
  }
  const tabs=<div role="tablist" aria-label="Messages and announcements" className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-100 p-1 sm:max-w-md">
    {[['messages','Messages',unreadMessages],['announcements','Announcements',unreadAnnouncements]].map(([id,label,count])=><button key={id} role="tab" aria-selected={tab===id} onClick={()=>setMessagesTab(id)} className={`flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-bold transition ${tab===id?'bg-white text-brand-700 shadow-sm':'text-slate-500'}`}>{label}{count>0&&<span aria-label={`${count} unread`} className="rounded-full bg-coral-500 px-1.5 text-xs text-white">{count}</span>}</button>)}
  </div>
  if(tab==='announcements') return <div className="space-y-4">{tabs}<Announcements/></div>
  if(!conversations.length) return <div className="space-y-4">{tabs}<ParentContact compact/><KnitEmpty image="/cinema/spots/letter.webp" title="No conversations yet" hint={role==='parent'?'Your daycare will start a family conversation after linking your child.':'A private family thread appears when a parent joins. Invite a guardian from Families or Account.'}/></div>
  return <div className="space-y-4">{tabs}<div className={`grid min-h-0 gap-4 ${only?'':'lg:grid-cols-[300px_minmax(0,1fr)]'} lg:h-[calc(100dvh-13rem)]`}>
    {!only&&<section aria-label="Conversation inbox" className={`card min-h-0 flex-col overflow-hidden !p-0 ${activeId?'hidden lg:flex':'flex'}`}>
      <div className="border-b border-line p-4"><h2 className="text-xl">Messages</h2><p className="text-sm text-slate-500">Private conversations with {role==='parent'?'your daycare':'families'}</p></div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">{conversations.map(c=><button key={c.id} onClick={()=>{setActiveId(c.id);setError('')}} className={`mb-1 flex min-h-20 w-full items-center gap-3 rounded-2xl p-3 text-left ${c.id===active?.id?'bg-brand-50':'hover:bg-slate-50'}`}>
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-xl">{c.emoji}</span>
        <span className="min-w-0 flex-1"><span className="flex items-center justify-between gap-2"><strong className="truncate text-sm">{c.name}</strong>{c.unread>0&&<span className="rounded-full bg-coral-500 px-2 py-1 text-xs text-white">{c.unread} unread</span>}</span><span className="mt-1 block truncate text-xs text-slate-500">{c.messages.at(-1)?.text || 'Start a conversation'}</span>{drafts[c.id]&&<span className="text-xs text-brand-600">Draft not sent yet</span>}</span>
      </button>)}</div>
    </section>}
    <section aria-label="Conversation" className={`card h-[calc(100dvh-17rem)] min-h-[320px] min-w-0 flex-col overflow-hidden !p-0 lg:h-auto ${open?'flex':'hidden lg:flex'}`}>
      {active&&<><header className="flex shrink-0 items-center gap-3 border-b border-line p-3">{!only&&<button aria-label="Back to inbox" className="btn-ghost !px-3 lg:hidden" onClick={()=>setActiveId(null)}><ArrowLeft size={18}/></button>}<span className="text-2xl">{only?'🏫':active.emoji}</span><div className="min-w-0"><h2 className="truncate text-base font-bold">{only?'Your daycare':active.name}</h2><p className="text-xs text-slate-500">{only?'Private, just you and the daycare':active.role}</p></div></header>
      <div ref={threadRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain bg-slate-50 p-4">{active.messages.map(m=><div key={m.id} className={`flex ${m.from==='me'?'justify-end':'justify-start'}`}><div className={`max-w-[85%] break-words rounded-2xl px-4 py-3 text-sm ${m.from==='me'?'bg-brand-600 text-white':'bg-white text-slate-700 shadow-sm'}`}><p className="whitespace-pre-wrap">{m.text}</p><p className={`mt-1 text-[11px] ${m.from==='me'?'text-white/80':'text-slate-500'}`}>{m.authorName && m.from!=='me'?m.authorName+' · ':''}{m.sentAt?new Date(m.sentAt).toLocaleString([],{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):m.time}</p></div></div>)}{!active.messages.length&&<p className="text-sm text-slate-500">No messages yet. Write the first one below.</p>}</div>
      <form onSubmit={send} className="shrink-0 border-t border-line bg-white p-3">{error&&<p role="alert" className="mb-2 text-sm text-coral-600">{error}</p>}<div className="flex items-end gap-2"><label className="min-w-0 flex-1"><span className="sr-only">Message</span><textarea rows={2} maxLength={5000} value={draft} onChange={e=>setDrafts(current=>({...current,[active.id]:e.target.value}))} onKeyDown={keyDown} placeholder="Write a message…" className="input min-h-12 resize-none"/></label><button type="submit" disabled={busy||!draft.trim()} aria-label="Send message" className="btn-primary min-h-12 !px-4">{busy?<Loader2 size={18} className="animate-spin"/>:<Send size={18}/>}</button></div>{!touchKeyboard()&&<p className="mt-1 text-[11px] text-slate-400">Enter to send · Shift + Enter for a new line</p>}</form></>}
    </section>
  </div>{role==='parent'&&<ParentContact compact/>}</div>
}
