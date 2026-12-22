import { useEffect, useState } from 'react'

// A phone can keep the app open for days, running an old version. Notice a newer
// deploy, offer it, and apply it by itself after a break when nothing is in progress.
const holds = new Set()
export const holdUpdates = (key, busy) => { if (busy) holds.add(key); else holds.delete(key) }
export const entryScript = html => html.match(/\/assets\/index-[\w-]+\.js/)?.[0] || null

const writing = () => [...document.querySelectorAll('textarea, input[type="text"], input:not([type])')].some(field => field.value.trim())

export function useAppUpdate() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const current = entryScript(document.querySelector('script[type="module"][src*="/assets/index-"]')?.getAttribute('src') || '')
    if (!current) return
    let found = false, checked = 0, hiddenAt = 0, stopped = false
    const check = async () => {
      if (found || Date.now() - checked < 60_000) return
      checked = Date.now()
      try {
        const response = await fetch('/', { cache: 'no-store' })
        const next = response.ok ? entryScript(await response.text()) : null
        if (!stopped && next && next !== current) { found = true; setReady(true) }
      } catch { /* offline: try again later */ }
    }
    const visibility = async () => {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return }
      await check()
      if (found && hiddenAt && Date.now() - hiddenAt > 10 * 60_000 && !holds.size && !writing()) window.location.reload()
    }
    check()
    const timer = setInterval(check, 15 * 60_000)
    document.addEventListener('visibilitychange', visibility)
    return () => { stopped = true; clearInterval(timer); document.removeEventListener('visibilitychange', visibility) }
  }, [])
  return ready
}
