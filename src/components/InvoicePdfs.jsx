import { useMemo, useRef, useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { FileText, Upload, Download, Eye, Trash2, CheckCircle2, Clock, Loader2, X, Receipt } from 'lucide-react'
import { api } from '../../convex/_generated/api'
import { useApp } from '../context/AppContext.jsx'
import { Card } from './ui.jsx'
import { usePrivateDownload, usePrivateOpen } from '../lib/files.js'

const money = value => value === null || value === undefined ? '' : new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(value)
const day = iso => iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : ''
const stamp = at => new Date(at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })
const size = bytes => bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`
const monthTitle = () => `${new Date().toLocaleDateString('en-CA', { month: 'long', year: 'numeric' })} invoice`
const errorText = (error, fallback) => typeof error?.data === 'string' ? error.data : (error?.message && !/Server Error|Uncaught/.test(error.message) ? error.message : fallback)

function StatusPill({ status }) {
  return status === 'paid'
    ? <span className="inline-flex items-center gap-1.5 rounded-full bg-mint-400/15 px-3 py-1 text-xs font-bold text-mint-600"><CheckCircle2 size={14}/>Paid</span>
    : <span className="inline-flex items-center gap-1.5 rounded-full bg-sunshine-400/20 px-3 py-1 text-xs font-bold text-sunshine-600"><Clock size={14}/>Unpaid</span>
}

function UploadForm({ onDone }) {
  const { childrenList, uploadImage, pushToast } = useApp()
  const create = useMutation(api.invoiceFiles.create)
  const [childId, setChildId] = useState(''), [title, setTitle] = useState(monthTitle()), [amount, setAmount] = useState(''), [dueDate, setDueDate] = useState('')
  const [paid, setPaid] = useState(false), [tell, setTell] = useState(true), [file, setFile] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const picker = useRef(null)
  const child = childrenList.find(c => c.id === childId)
  const unlinked = child && !child.parentUserId && !(child.guardianUserIds || []).length
  const pick = event => {
    const next = event.target.files?.[0]; event.target.value = ''
    if (!next) return
    if (next.type !== 'application/pdf') { setError('Please choose a PDF file.'); return }
    if (next.size > 8 * 1024 * 1024) { setError('That PDF is over 8 MB. Export a smaller one and try again.'); return }
    setError(''); setFile(next)
  }
  const submit = async event => {
    event.preventDefault()
    if (!childId || !file || !title.trim()) { setError(!childId ? 'Choose the family this invoice is for.' : !file ? 'Choose the invoice PDF.' : 'Give the invoice a name.'); return }
    setBusy(true); setError('')
    try {
      const storageId = await uploadImage(file, 'invoice-pdf')
      await create({ childId, title: title.trim(), storageId, fileName: file.name, size: file.size, ...(amount !== '' ? { amount: Number(amount) } : {}), ...(dueDate ? { dueDate } : {}), status: paid ? 'paid' : 'unpaid', notify: tell })
      pushToast(`Invoice added for ${child.first || child.name}.`, { emoji: '🧾', tone: 'mint' })
      setFile(null); setAmount(''); setDueDate(''); setPaid(false); setTitle(monthTitle()); onDone?.()
    } catch (e) { setError(errorText(e, 'The invoice was not uploaded. Your details are still here; please try again.')) }
    finally { setBusy(false) }
  }
  return <form onSubmit={submit} className="space-y-4" aria-label="Upload an invoice">
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block text-sm font-bold text-slate-700">Family
        <select className="input mt-1" value={childId} onChange={e => setChildId(e.target.value)} required>
          <option value="">Choose a child…</option>
          {childrenList.map(c => <option key={c.id} value={c.id}>{c.name}{c.parent ? ` · ${c.parent}` : ''}</option>)}
        </select>
      </label>
      <label className="block text-sm font-bold text-slate-700">Invoice name
        <input className="input mt-1" maxLength={120} value={title} onChange={e => setTitle(e.target.value)} placeholder="November 2026 invoice" required />
      </label>
      <label className="block text-sm font-bold text-slate-700">Amount <span className="font-medium text-slate-400">(optional)</span>
        <input className="input mt-1" inputMode="decimal" type="number" min="0" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} placeholder="1250.00" />
      </label>
      <label className="block text-sm font-bold text-slate-700">Due date <span className="font-medium text-slate-400">(optional)</span>
        <input className="input mt-1" type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} />
      </label>
    </div>
    {unlinked && <p className="rounded-2xl bg-slate-50 px-4 py-3 text-sm text-slate-600">No parent account is linked to {child.first || child.name} yet. They will see this invoice as soon as they join.</p>}
    <input ref={picker} type="file" accept="application/pdf,.pdf" className="sr-only" onChange={pick} aria-label="Choose invoice PDF" />
    <button type="button" onClick={() => picker.current?.click()} className={`flex w-full items-center gap-4 rounded-3xl border-2 border-dashed p-5 text-left transition ${file ? 'border-brand-400 bg-brand-50/50' : 'border-line bg-slate-50 hover:border-brand-300 hover:bg-brand-50/30'}`}>
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white text-brand-600 shadow-sm">{file ? <FileText size={22}/> : <Upload size={22}/>}</span>
      <span className="min-w-0"><strong className="block truncate text-sm text-slate-800">{file ? file.name : 'Choose the invoice PDF'}</strong><span className="block text-xs text-slate-500">{file ? `${size(file.size)} · tap to choose a different file` : 'PDF up to 8 MB. Only this family will see it.'}</span></span>
      {file && <span role="button" tabIndex={0} aria-label="Remove chosen file" onClick={e => { e.stopPropagation(); setFile(null) }} onKeyDown={e => { if (e.key === 'Enter') { e.stopPropagation(); setFile(null) } }} className="ml-auto rounded-full p-2 text-slate-400 hover:bg-white"><X size={16}/></span>}
    </button>
    <div className="space-y-1">
      <label className="flex min-h-11 items-center gap-3 text-sm font-medium text-slate-700"><input type="checkbox" className="h-5 w-5" checked={paid} onChange={e => setPaid(e.target.checked)} />This invoice is already paid</label>
      <label className="flex min-h-11 items-center gap-3 text-sm font-medium text-slate-700"><input type="checkbox" className="h-5 w-5" checked={tell} onChange={e => setTell(e.target.checked)} />Let the family know (in the app, and by email if they have it on)</label>
    </div>
    {error && <p role="alert" className="rounded-2xl bg-coral-400/15 px-4 py-3 text-sm font-semibold text-coral-600">{error}</p>}
    <button type="submit" className="btn-primary w-full sm:w-auto" disabled={busy}>{busy ? <Loader2 size={16} className="animate-spin"/> : <Upload size={16}/>}{busy ? 'Uploading…' : 'Add invoice'}</button>
  </form>
}

export function InvoicePdfManager() {
  const rows = useQuery(api.invoiceFiles.list, {})
  const setStatus = useMutation(api.invoiceFiles.setStatus), remove = useMutation(api.invoiceFiles.remove)
  const { pushToast } = useApp()
  const open = usePrivateOpen(), download = usePrivateDownload()
  const [filter, setFilter] = useState('all'), [busy, setBusy] = useState(''), [error, setError] = useState(''), [showForm, setShowForm] = useState(undefined)
  const unpaid = (rows || []).filter(r => r.status === 'unpaid'), paid = (rows || []).filter(r => r.status === 'paid')
  const shown = useMemo(() => (rows || []).filter(r => filter === 'all' || r.status === filter), [rows, filter])
  const run = async (key, fn, fallback) => { setBusy(key); setError(''); try { await fn() } catch (e) { setError(errorText(e, fallback)) } finally { setBusy('') } }
  const adding = showForm ?? (rows !== undefined && rows.length === 0)
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="max-w-xl text-sm text-slate-500">Upload each invoice you prepare. The family opens it from their app and sees whether it is paid. Nobody else can see it.</p>
      <button className={adding ? 'btn-ghost' : 'btn-primary'} aria-expanded={adding} onClick={() => setShowForm(!adding)}>{adding ? <><X size={16}/>Close</> : <><Upload size={16}/>Add invoice</>}</button>
    </div>
    {adding && <Card>
      <h2 className="flex items-center gap-2 text-2xl"><Upload size={20} className="text-brand-600"/>Add an invoice</h2>
      <div className="mt-4"><UploadForm onDone={() => setShowForm(false)} /></div>
    </Card>}
    <Card className="!p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
        <div><h2 className="text-2xl">Invoices you’ve shared</h2><p className="text-sm text-slate-500">{rows ? `${unpaid.length} unpaid · ${paid.length} paid` : 'Loading…'}</p></div>
        <div className="flex gap-2" role="group" aria-label="Filter invoices">
          {[['all', 'All'], ['unpaid', 'Unpaid'], ['paid', 'Paid']].map(([key, label]) => <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)} className={`min-h-10 rounded-full px-4 text-sm font-bold ${filter === key ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>{label}</button>)}
        </div>
      </div>
      {error && <p role="alert" className="m-4 rounded-2xl bg-coral-400/15 px-4 py-3 text-sm font-semibold text-coral-600">{error}</p>}
      {rows && !shown.length && <div className="p-8 text-center"><Receipt size={32} className="mx-auto text-slate-300"/><p className="mt-3 text-sm font-semibold text-slate-500">{rows.length ? `No ${filter} invoices.` : 'No invoices yet. Add your first one above.'}</p></div>}
      <ul className="divide-y divide-line">
        {shown.map(inv => <li key={inv.id} className="p-4">
          <div className="flex flex-wrap items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-50 text-brand-600"><FileText size={20}/></span>
            <div className="min-w-0 flex-1 basis-56">
              <strong className="block break-words text-base text-slate-800">{inv.title}</strong>
              <span className="block text-sm text-slate-500">{inv.childName}{inv.family ? ` · ${inv.family}` : ''}</span>
              <span className="mt-0.5 block text-xs text-slate-400">Added {stamp(inv.createdAt)} · {size(inv.size)}{inv.amount !== null ? ` · ${money(inv.amount)}` : ''}{inv.dueDate && inv.status === 'unpaid' ? ` · due ${day(inv.dueDate)}` : ''}{inv.paidOn ? ` · paid ${day(inv.paidOn)}` : ''}</span>
            </div>
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <div role="group" aria-label={`Payment status for ${inv.title}`} className="inline-flex rounded-full bg-slate-100 p-1">
                {[['unpaid', 'Unpaid'], ['paid', 'Paid']].map(([key, label]) => <button key={key} aria-pressed={inv.status === key} disabled={busy === inv.id} onClick={() => inv.status !== key && run(inv.id, () => setStatus({ id: inv.id, status: key }).then(() => pushToast(`Marked ${key}.`, { emoji: key === 'paid' ? '✅' : '🕓', tone: key === 'paid' ? 'mint' : 'brand' })), 'Could not update the status. Please retry.')}
                  className={`min-h-9 rounded-full px-4 text-sm font-bold transition ${inv.status === key ? (key === 'paid' ? 'bg-mint-500 text-white shadow-sm' : 'bg-sunshine-400 text-slate-900 shadow-sm') : 'text-slate-500 hover:text-slate-800'}`}>{label}</button>)}
              </div>
              <button className="btn-ghost !min-h-10 !px-3" aria-label={`View ${inv.title}`} onClick={() => run('v' + inv.id, () => open(inv.storageId, inv.fileName), 'Could not open the PDF.')}><Eye size={16}/><span className="hidden sm:inline">View</span></button>
              <button className="btn-ghost !min-h-10 !px-3" aria-label={`Download ${inv.title}`} onClick={() => run('d' + inv.id, () => download(inv.storageId, inv.fileName), 'Could not download the PDF.')}><Download size={16}/></button>
              <button className="btn-ghost !min-h-10 !px-3 text-coral-600" aria-label={`Delete ${inv.title}`} onClick={() => { if (window.confirm(`Delete “${inv.title}”? The family will no longer see it.`)) run(inv.id, () => remove({ id: inv.id }), 'Could not delete the invoice.') }}><Trash2 size={16}/></button>
            </div>
          </div>
        </li>)}
      </ul>
    </Card>
  </div>
}

// Parent view: only their own child's invoices.
export function MyInvoicePdfs() {
  const rows = useQuery(api.invoiceFiles.list, {})
  const open = usePrivateOpen(), download = usePrivateDownload()
  const [error, setError] = useState(''), [busy, setBusy] = useState('')
  if (!rows?.length) return null
  const run = async (key, fn, fallback) => { setBusy(key); setError(''); try { await fn() } catch (e) { setError(errorText(e, fallback)) } finally { setBusy('') } }
  return <section aria-labelledby="my-invoices" className="space-y-3">
    <h2 id="my-invoices" className="flex items-center gap-2 text-2xl"><Receipt size={20} className="text-brand-600"/>Your invoices</h2>
    {error && <p role="alert" className="rounded-2xl bg-coral-400/15 px-4 py-3 text-sm font-semibold text-coral-600">{error}</p>}
    {rows.map(inv => <Card key={inv.id} className="!p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${inv.status === 'paid' ? 'bg-mint-400/15 text-mint-600' : 'bg-sunshine-400/20 text-sunshine-600'}`}><FileText size={22}/></span>
        <div className="min-w-0 flex-1 basis-48">
          <strong className="block break-words text-lg text-slate-800">{inv.title}</strong>
          <span className="block text-sm text-slate-500">{inv.childName}{inv.amount !== null ? ` · ${money(inv.amount)}` : ''}{inv.status === 'unpaid' && inv.dueDate ? ` · due ${day(inv.dueDate)}` : ''}{inv.status === 'paid' && inv.paidOn ? ` · paid ${day(inv.paidOn)}` : ''}</span>
        </div>
        <StatusPill status={inv.status} />
        <div className="flex w-full gap-2 sm:w-auto">
          <button className="btn-primary !min-h-11 flex-1 sm:flex-none" disabled={busy === inv.id} onClick={() => run(inv.id, () => open(inv.storageId, inv.fileName), 'We could not open this invoice. Please try again.')}>{busy === inv.id ? <Loader2 size={16} className="animate-spin"/> : <Eye size={16}/>}View invoice</button>
          <button className="btn-ghost !min-h-11" aria-label={`Download ${inv.title}`} onClick={() => run('d' + inv.id, () => download(inv.storageId, inv.fileName), 'We could not download this invoice. Please try again.')}><Download size={16}/></button>
        </div>
      </div>
    </Card>)}
  </section>
}
