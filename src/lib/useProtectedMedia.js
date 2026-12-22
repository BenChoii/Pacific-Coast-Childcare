import { useEffect, useMemo, useState } from 'react'
import { useAuthToken } from '@convex-dev/auth/react'
import { siteBase } from './files.js'

// Private photos are decrypted by the server and are never cached by the browser
// (no-store). Keep each one in memory for this signed-in person so reopening a
// screen, loading more, or a routine token refresh does not download it again.
// Nothing is written to disk; signing out or switching accounts empties it.
const LIMIT = 600
const cache = new Map() // storageId -> object URL, least recently used first
const inflight = new Map()
let owner = null

const subject = token => {
  try { return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub.split('|')[0] }
  catch { return token }
}
const empty = () => { for (const url of cache.values()) URL.revokeObjectURL(url); cache.clear(); inflight.clear() }
const claim = token => { const next = token ? subject(token) : null; if (next !== owner) { empty(); owner = next } }
const touch = id => { const url = cache.get(id); if (url) { cache.delete(id); cache.set(id, url) } return url }
const remember = (id, url) => {
  cache.set(id, url)
  while (cache.size > LIMIT) { const [oldest, stale] = cache.entries().next().value; cache.delete(oldest); URL.revokeObjectURL(stale) }
}

function fetchImage(id, token) {
  if (inflight.has(id)) return inflight.get(id)
  const forOwner = owner
  const request = (async () => {
    const response = await fetch(`${siteBase()}/files/private?storageId=${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${token}` } })
    if (!response.ok) throw new Error('Image unavailable')
    const blob = await response.blob()
    if (!blob.type.startsWith('image/')) throw new Error('Image unavailable')
    const url = URL.createObjectURL(blob)
    // The account changed while this was downloading: do not keep it.
    if (forOwner !== owner) { URL.revokeObjectURL(url); throw new Error('Signed out') }
    remember(id, url)
    return url
  })().finally(() => inflight.delete(id))
  inflight.set(id, request)
  return request
}

export function useProtectedMedia(rows) {
  const token = useAuthToken()
  claim(token)
  const ids = [...new Set(rows.filter(row => row.imageId && !row.imageUrl).map(row => row.imageId))]
  const key = ids.join(',')
  const [version, setVersion] = useState(0)
  const [errors, setErrors] = useState({})
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let current = true
    if (!token || !key) return
    const missing = ids.filter(id => !cache.has(id))
    const load = async () => {
      // Bound concurrent image downloads on parents' phones.
      for (let offset = 0; offset < missing.length; offset += 4) {
        if (!current) break
        await Promise.all(missing.slice(offset, offset + 4).map(id => fetchImage(id, token)
          .then(() => { if (current) setErrors(e => e[id] ? { ...e, [id]: false } : e) })
          .catch(() => { if (current) setErrors(e => ({ ...e, [id]: true })) })))
        if (current) setVersion(value => value + 1)
      }
    }
    load()
    return () => { current = false }
  }, [owner, !token, key, retry])
  return useMemo(() => rows.map(row => {
    if (!row.imageId || row.imageUrl) return row
    const url = token ? touch(row.imageId) || null : null
    return { ...row, imageUrl: url, imageLoading: !!token && !url && !errors[row.imageId], imageError: !url && !!errors[row.imageId], retryImage: () => { setErrors(e => ({ ...e, [row.imageId]: false })); setRetry(value => value + 1) } }
  }), [rows, version, errors, token])
}

// Grid tiles use the small copy where a photo has one. Adds thumbUrl and leaves
// the full picture's fields alone, so a viewer can load that separately.
export function useThumbs(rows) {
  const small = useProtectedMedia(useMemo(() => rows.map(row => ({ key: row.id, imageId: row.thumbId || row.imageId, imageUrl: row.thumbId ? undefined : row.imageUrl })), [rows]))
  return rows.map((row, i) => ({ ...row, thumbUrl: small[i]?.imageUrl || null, thumbLoading: !!small[i]?.imageLoading, thumbError: !!small[i]?.imageError, retryThumb: small[i]?.retryImage }))
}
