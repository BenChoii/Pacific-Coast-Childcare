import { useRef, useState } from 'react'
import { useApp } from '../../context/AppContext.jsx'

// A heart is only shown once the server has accepted it.
export function useLikes(onError) {
  const { likePhoto } = useApp()
  const [values, setValues] = useState({})
  const [busy, setBusy] = useState([])
  const requests = useRef(new Set())
  // Compared with what the row says now, so a count the server has already updated is not added twice.
  const apply = shots => shots.map(shot => values[shot.key] === undefined ? shot : { ...shot, liked: values[shot.key], likes: Math.max(0, shot.likes + Number(values[shot.key]) - Number(!!shot.liked)) })
  const like = async shot => {
    if (requests.current.has(shot.key)) return
    requests.current.add(shot.key); setBusy(keys => [...keys, shot.key])
    try {
      const result = await likePhoto(shot.ids[0])
      setValues(current => ({ ...current, [shot.key]: result?.liked ?? !shot.liked }))
    } catch { onError?.('Your reaction could not be saved. Please try again.') }
    finally { requests.current.delete(shot.key); setBusy(keys => keys.filter(key => key !== shot.key)) }
  }
  return { apply, like, liking: key => busy.includes(key) }
}
