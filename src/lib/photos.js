// Shared photo helpers. A picture tagged with several children is stored as one
// row per child, so screens group rows back into one "shot" per picture.
export function groupShots(rows) {
  const shots = new Map()
  for (const row of rows) {
    const key = row.imageId || row.id
    const name = row.audience === 'family' && row.childName ? row.childName.split(' ')[0] : null
    const shot = shots.get(key)
    if (!shot) { shots.set(key, { ...row, key, ids: [row.id], names: name ? [name] : [], likes: row.likes || 0, liked: !!row.liked }); continue }
    if (shot.ids.includes(row.id)) continue
    shot.ids.push(row.id)
    shot.likes += row.likes || 0
    shot.liked ||= !!row.liked
    if (name && !shot.names.includes(name)) shot.names.push(name)
  }
  return [...shots.values()]
}

const noon = date => new Date(`${date}T12:00:00Z`)
export function dayLabel(date, today) {
  if (!date) return 'Earlier'
  if (date === today) return 'Today'
  if (today && noon(today) - noon(date) === 86_400_000) return 'Yesterday'
  return noon(date).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC', ...(today && date.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}) })
}

export function byDay(shots) {
  const days = new Map()
  for (const shot of shots) {
    const date = shot.date || ''
    if (!days.has(date)) days.set(date, [])
    days.get(date).push(shot)
  }
  return [...days]
}

// Which children's families have not received a photo yet, given today's rows.
export function childrenWithoutPhoto(children, rows) {
  return children.filter(child => !rows.some(row => row.audience === 'family'
    ? row.childId === child.id
    : !row.room || row.room === 'All rooms' || row.room === child.room))
}

const seenKey = viewer => `mitten-photos-seen:${viewer || 'demo'}`
export const lastSeen = viewer => { try { return Number(localStorage.getItem(seenKey(viewer))) || 0 } catch { return 0 } }
export const markSeen = viewer => { try { localStorage.setItem(seenKey(viewer), String(Date.now())) } catch { /* private mode */ } }

// Set by the dashboard "no photo yet" buttons, read once by the share screen.
const FOR_KEY = 'mitten-photo-for'
export const askForPhotoOf = childId => { try { sessionStorage.setItem(FOR_KEY, childId) } catch { /* private mode */ } }
export const takePhotoRequest = () => { try { const id = sessionStorage.getItem(FOR_KEY); sessionStorage.removeItem(FOR_KEY); return id } catch { return null } }

export const fileName = shot => `${(shot.names?.join('-') || 'daycare').replace(/[^\p{L}\p{N}-]+/gu, '')}-${shot.date || 'photo'}`
