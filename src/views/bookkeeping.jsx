import { errorText } from '../lib/errors.js'
import { useRef, useState } from 'react'
import { useQuery, useMutation } from 'convex/react'
import { api } from '../../convex/_generated/api'
import { BookOpen, Upload, X, FileText, Trash2, Download, Receipt, CheckCircle2, AlertTriangle } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { usePrivateDownload } from '../lib/files.js'
import { SectionHeader, StatCard, Pill, KnitEmpty } from '../components/ui.jsx'

const money = (n) => `$${Number(n || 0).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
// CRA-style expense buckets a Canadian daycare actually uses.
const CATEGORIES = [
  'Supplies & materials', 'Food & snacks', 'Toys & equipment', 'Rent', 'Utilities',
  'Wages & subcontractors', 'Insurance', 'Office & admin', 'Repairs & maintenance',
  'Professional fees', 'Advertising & web', 'Vehicle & travel', 'Training', 'Bank & merchant fees', 'Other',
]
const KINDS = [['receipt', 'Receipt'], ['invoice', 'Invoice'], ['statement', 'Statement'], ['other', 'Other']]

function BooksLocked() {
  return (
    <div className="mx-auto max-w-2xl py-10">
      <div className="rounded-4xl border border-line bg-white/80 p-10 text-center shadow-playful backdrop-blur">
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-3xl bg-gradient-to-br from-mint-400 to-brand-500 text-white shadow-md"><BookOpen size={28} /></div>
        <p className="eyebrow">Pro add-on</p>
        <h1 className="mt-1 text-3xl text-brand-700">Bookkeeping, done for you</h1>
        <p className="mx-auto mt-3 max-w-md text-sm font-medium leading-relaxed text-slate-500">
          Snap a photo of every receipt and invoice. We organize them by category, track your GST/HST, and hand your accountant a tidy export — so you spend less at tax time.
        </p>
        <button className="btn-primary mx-auto mt-6 px-7 py-3" onClick={() => (window.location.href = '/app?upgrade=bookkeeping')}><Receipt size={18} /> Add bookkeeping to my plan</button>
      </div>
    </div>
  )
}

function Field({ label, children }) {
  return <label className="block"><span className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-400">{label}</span>{children}</label>
}

export function BookkeepingStudio() {
  const { facility, pushToast, uploadImage } = useApp()
  const downloadPrivate = usePrivateDownload()
  const enabled = facility?.addons?.bookkeeping
  const [includeArchived, setIncludeArchived] = useState(false)
  const docs = useQuery(api.bookkeeping.listByFacility, { includeArchived }) ?? []
  const summary = useQuery(api.bookkeeping.summary)
  const add = useMutation(api.bookkeeping.add)
  const update = useMutation(api.bookkeeping.update)
  const remove = useMutation(api.bookkeeping.remove)
  const fileInput = useRef(null)
  const [busy, setBusy] = useState(false)
  const [edit, setEdit] = useState(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [filter, setFilter] = useState('all')

  if (!enabled) return <BooksLocked />

  const shown = filter === 'all' ? docs : docs.filter((d) => (d.category || 'Uncategorized') === filter)

  const onFiles = async (files) => {
    if (!files?.length) return
    setBusy(true)
    setError('')
    let added = 0
    try {
      for (const file of files) {
        const storageId = await uploadImage(file, 'bookkeeping')
        await add({ storageId, fileName: file.name, mimeType: file.type, kind: file.type === 'application/pdf' ? 'invoice' : 'receipt', direction: 'expense' })
        added++
      }
      pushToast(`${files.length} document${files.length > 1 ? 's' : ''} added — tap to categorize 📄`, { emoji: '📄', tone: 'brand' })
    } catch (e) { setError(`${added ? `${added} document(s) were added. ` : ''}${errorText(e, 'Upload failed. Please try again.')}`) }
    finally { setBusy(false); if (fileInput.current) fileInput.current.value = '' }
  }

  const performSave = async (status) => {
    setSaving(true); setError('')
    try { await save(edit, update, status); setEdit(null); pushToast(status === 'filed' ? 'Filed ✅' : 'Saved', { emoji: '✅', tone: 'mint' }) }
    catch (e) { setError(errorText(e, 'Could not save. Your changes are still here.')) }
    finally { setSaving(false) }
  }
  const download = async (doc) => {
    setError('')
    try { await downloadPrivate(doc.storageId, doc.fileName || 'document') }
    catch (e) { setError(errorText(e, 'Could not download this document.')) }
  }

  const exportCsv = () => {
    const head = ['Date', 'Vendor', 'Category', 'Kind', 'Type', 'Amount', 'GST/HST', 'Status', 'Notes']
    const rows = docs.map((d) => [d.docDate || '', d.vendor || '', d.category || 'Uncategorized', d.kind || '', d.direction || 'expense', d.amount ?? '', d.taxAmount ?? '', d.archivedAt ? 'archived' : d.status, (d.notes || '').replace(/\n/g, ' ')])
    const csv = [head, ...rows].map((r) => r.map((c) => `"${String(c).replace(/^[=+@\-]/, "\'$&").replace(/"/g, '""')}"`).join(',')).join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    a.download = `bookkeeping-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        eyebrow="Director bookkeeping"
        title="Bookkeeping 📚"
        subtitle="Upload receipts & invoices — we organize them for tax time."
        action={
          <div className="flex gap-2">
            <button className="btn-ghost px-3 py-2" onClick={exportCsv} disabled={!docs.length}><Download size={16} /> Export</button>
            <button className="btn-primary px-4 py-2" onClick={() => fileInput.current?.click()} disabled={busy}><Upload size={16} /> {busy ? 'Uploading…' : 'Upload'}</button>
          </div>
        }
      />
      <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf" multiple hidden onChange={(e) => onFiles([...e.target.files])} />

      {error && <p role="alert" className="rounded-xl bg-coral-50 p-3 text-sm text-coral-600">{error}</p>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard icon={Receipt} label="Expenses (total)" value={money(summary?.expense)} gradient="from-brand-400 to-grape-500" />
        <StatCard icon={FileText} label="GST/HST tracked" value={money(summary?.tax)} gradient="from-mint-400 to-mint-500" delay={0.04} />
        <StatCard icon={AlertTriangle} label="To categorize" value={summary?.unreviewed ?? 0} gradient="from-sunshine-400 to-coral-500" delay={0.08} />
        <StatCard icon={BookOpen} label="Documents" value={summary?.count ?? 0} gradient="from-sky-400 to-brand-500" delay={0.12} />
      </div>

      <div className="flex items-center gap-2 rounded-2xl border border-dashed border-brand-200 bg-brand-50/40 px-4 py-3 text-sm text-brand-600">
        <FileText size={16} className="shrink-0" />
        <span>Upload your receipts &amp; invoices, then <strong>tap any one</strong> to add its vendor, amount &amp; GST and file it. Export the whole lot for your accountant anytime.</span>
      </div>

      <label className="flex items-center gap-2 text-sm text-slate-500"><input type="checkbox" checked={includeArchived} onChange={e => setIncludeArchived(e.target.checked)} /> Include archived documents</label>
      {/* category filter */}
      {summary?.byCategory?.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          <button onClick={() => setFilter('all')} className={`rounded-full px-3 py-1 text-xs font-bold ${filter === 'all' ? 'bg-brand-500 text-white' : 'bg-slate-100 text-slate-500'}`}>All · {money(summary.expense)}</button>
          {summary.byCategory.map((c) => (
            <button key={c.category} onClick={() => setFilter(c.category)} className={`rounded-full px-3 py-1 text-xs font-bold ${filter === c.category ? 'bg-brand-500 text-white' : 'bg-slate-100 text-slate-500'}`}>{c.category} · {money(c.total)}</button>
          ))}
        </div>
      )}

      {docs.length === 0 ? (
        <KnitEmpty image="/cinema/spots/letter.webp" title="No documents yet" hint="Upload a receipt or invoice (photo or PDF) and we’ll help you file it." action={<button className="btn-primary px-5 py-2.5" onClick={() => fileInput.current?.click()}><Upload size={16} /> Upload your first</button>} />
      ) : (
        <>
          {/* Phone: card list — a multi-column table can't fit a phone without clipping */}
          <div className="space-y-2.5 sm:hidden">
            {shown.map((d) => (
              <button
                key={d.id}
                onClick={() => setEdit({ ...d, amount: d.amount ?? '', taxAmount: d.taxAmount ?? '', category: d.category || '', vendor: d.vendor || '', docDate: d.docDate || '', notes: d.notes || '', kind: d.kind || 'receipt' })}
                className="flex w-full items-center gap-3 rounded-2xl border border-line bg-white/80 p-3.5 text-left shadow-card transition active:scale-[0.99]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-700">{d.hasFile ? <FileText size={14} className="shrink-0 text-brand-400" /> : null}<span className="truncate">{d.vendor || <span className="text-slate-300">Untitled</span>}</span></div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">{d.category ? <Pill className="bg-brand-50 text-brand-600">{d.category}</Pill> : null}{d.docDate ? <span className="text-xs text-slate-400">{d.docDate}</span> : null}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="font-bold text-slate-700">{d.amount != null ? money(d.amount) : '—'}</div>
                  <div className="mt-0.5">{d.archivedAt ? <span className="text-xs font-bold text-slate-400">Archived</span> : d.status === 'filed' ? <span className="inline-flex items-center gap-1 text-[11px] font-bold text-mint-600"><CheckCircle2 size={12} /> Filed</span> : <span className="text-[11px] font-semibold text-sunshine-600">To review</span>}</div>
                </div>
              </button>
            ))}
          </div>

          {/* Tablet / desktop: full table */}
          <div className="hidden overflow-hidden rounded-3xl border border-line bg-white/80 shadow-card sm:block">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs font-bold uppercase tracking-wide text-slate-400">
                <tr><th className="px-4 py-3">Vendor</th><th className="px-3 py-3">Date</th><th className="px-3 py-3">Category</th><th className="px-3 py-3 text-right">Amount</th><th className="px-3 py-3 text-right">GST</th><th className="px-3 py-3">Status</th><th className="px-3 py-3"></th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {shown.map((d) => (
                  <tr key={d.id} className="cursor-pointer hover:bg-brand-50/40" onClick={() => setEdit({ ...d, amount: d.amount ?? '', taxAmount: d.taxAmount ?? '', category: d.category || '', vendor: d.vendor || '', docDate: d.docDate || '', notes: d.notes || '', kind: d.kind || 'receipt' })}>
                    <td className="px-4 py-3"><div className="flex items-center gap-2 font-semibold text-slate-700">{d.hasFile ? <FileText size={15} className="shrink-0 text-brand-400" /> : null}<span className="min-w-0 truncate">{d.vendor || <span className="text-slate-300">Untitled</span>}</span></div></td>
                    <td className="px-3 py-3 text-slate-500">{d.docDate || '—'}</td>
                    <td className="px-3 py-3">{d.category ? <Pill className="bg-brand-50 text-brand-600">{d.category}</Pill> : <span className="text-slate-300">—</span>}</td>
                    <td className="px-3 py-3 text-right font-semibold text-slate-700">{d.amount != null ? money(d.amount) : '—'}</td>
                    <td className="px-3 py-3 text-right text-slate-500">{d.taxAmount != null ? money(d.taxAmount) : '—'}</td>
                    <td className="px-3 py-3">{d.archivedAt ? <span className="text-xs font-bold text-slate-400">Archived</span> : d.status === 'filed' ? <span className="inline-flex items-center gap-1 text-xs font-bold text-mint-600"><CheckCircle2 size={13} /> Filed</span> : <span className="text-xs font-semibold text-sunshine-600">To review</span>}</td>
                    <td className="px-3 py-3 text-right">{d.hasFile && <button onClick={(e) => { e.stopPropagation(); download(d) }} className="text-brand-400 hover:text-brand-600">Download</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {edit && (
        <Modal title={edit.fileName || 'Document'} onClose={() => { if (!saving) setEdit(null) }}>
          <div className="space-y-3">
            {error && <p role="alert" className="text-sm text-coral-600">{error}</p>}
            {edit.hasFile && <button className="btn-ghost" onClick={() => download(edit)}><Download size={15} /> Download original document</button>}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Vendor"><input className="input" value={edit.vendor} onChange={(e) => setEdit({ ...edit, vendor: e.target.value })} placeholder="Costco, BC Hydro…" /></Field>
              <Field label="Date"><input type="date" className="input" value={edit.docDate} onChange={(e) => setEdit({ ...edit, docDate: e.target.value })} /></Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Amount (incl. tax)"><input type="number" step="0.01" className="input" value={edit.amount} onChange={(e) => setEdit({ ...edit, amount: e.target.value })} placeholder="0.00" /></Field>
              <Field label="GST/HST"><input type="number" step="0.01" className="input" value={edit.taxAmount} onChange={(e) => setEdit({ ...edit, taxAmount: e.target.value })} placeholder="0.00" /></Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Category">
                <select className="input" value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>
                  <option value="">Choose…</option>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </Field>
              <Field label="Type">
                <select className="input" value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}>
                  {KINDS.map(([id, l]) => <option key={id} value={id}>{l}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Notes"><input className="input" value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} placeholder="Optional" /></Field>
            <div className="flex gap-2 pt-1">
              <button className="btn-ghost px-3 py-2 text-coral-500" disabled={saving || !!edit.archivedAt} aria-label="Archive document" onClick={async () => { if (!confirm('Archive this bookkeeping document? The record and original file will be preserved.')) return; setSaving(true); setError(''); try { await remove({ id: edit.id }); setEdit(null) } catch (e) { setError(errorText(e, 'Could not archive this document.')) } finally { setSaving(false) } }}><Trash2 size={15} /> Archive</button>
              <button className="btn-ghost flex-1 py-2" disabled={saving} onClick={() => performSave('unreviewed')}>Save</button>
              <button className="btn-primary flex-1 py-2" disabled={saving} onClick={() => performSave('filed')}><CheckCircle2 size={15} /> File it</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

async function save(edit, update, status) {
  await update({
    clearFields: ['vendor', 'docDate', 'amount', 'taxAmount', 'category', 'notes'].filter(key => edit[key] === ''),
    id: edit.id, vendor: edit.vendor || undefined, docDate: edit.docDate || undefined,
    amount: edit.amount === '' ? undefined : Number(edit.amount),
    taxAmount: edit.taxAmount === '' ? undefined : Number(edit.taxAmount),
    category: edit.category || undefined, kind: edit.kind, notes: edit.notes || undefined, status,
  })
}

function Modal({ title, onClose, children }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-0 backdrop-blur-sm sm:items-center sm:p-6" onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-4xl border border-line bg-white p-6 shadow-playful sm:rounded-4xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="truncate text-xl font-extrabold text-brand-700">{title}</h2>
          <button className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100" onClick={onClose}><X size={20} /></button>
        </div>
        {children}
      </div>
    </div>
  )
}
