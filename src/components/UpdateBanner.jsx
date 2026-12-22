import { RefreshCw } from 'lucide-react'
import { useAppUpdate } from '../lib/appUpdate.js'

export default function UpdateBanner() {
  if (!useAppUpdate()) return null
  return <div role="status" className="fixed inset-x-3 top-3 z-[80] mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-slate-900 px-4 py-3 text-white shadow-2xl">
    <span className="min-w-0 flex-1 text-sm font-semibold">A newer version of Mitten is ready.</span>
    <button onClick={() => window.location.reload()} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-4 text-sm font-bold text-slate-900"><RefreshCw size={16} />Update</button>
  </div>
}
