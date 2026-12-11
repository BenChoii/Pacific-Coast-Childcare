import { useAuthToken } from '@convex-dev/auth/react'

// Where private files are served from: the explicit site URL, else the deployment URL's .site twin.
export const siteBase = () => import.meta.env.VITE_CONVEX_SITE_URL || import.meta.env.VITE_CONVEX_URL?.replace(/\.cloud\/?$/,'.site')

export async function fileToBase64(file) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(new Error('Could not read this file.'))
    reader.readAsDataURL(file)
  })
}

export async function prepareImage(file) {
  if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) throw new Error('Choose a JPEG, PNG, WebP or GIF image.')
  if (file.size > 20*1024*1024) throw new Error('Choose an image smaller than 20 MB.')
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1,1600/Math.max(bitmap.width,bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1,Math.round(bitmap.width*scale)); canvas.height = Math.max(1,Math.round(bitmap.height*scale))
    canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height)
    const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/webp',0.85))
    if (!blob) throw new Error('Could not prepare this image.')
    return blob
  } finally { bitmap.close() }
}

export function usePrivateDownload() {
  const token = useAuthToken()
  return async (storageId, filename='document') => {
    if (!token) throw new Error('Please sign in again to download this document.')
    const base = siteBase()
    if (!base) throw new Error('Document service unavailable.')
    const response = await fetch(`${base}/files/private?storageId=${encodeURIComponent(storageId)}`,{headers:{Authorization:`Bearer ${token}`}})
    if (!response.ok) throw new Error('This document is unavailable or your access has ended.')
    const blob = await response.blob(); const url = URL.createObjectURL(blob)
    const extension={'application/pdf':'.pdf','image/jpeg':'.jpg','image/png':'.png','image/webp':'.webp','image/gif':'.gif'}[blob.type]||''
    const link = document.createElement('a'); link.href=url; link.download=/\.[a-z0-9]{2,6}$/i.test(filename)?filename:filename+extension; link.click()
    setTimeout(()=>URL.revokeObjectURL(url),30_000)
  }
}

// Opens a private PDF in a new tab. The tab opens first (inside the tap) so phone browsers allow it,
// then fills in once the file arrives. Falls back to a normal download if pop-ups are blocked.
export function usePrivateOpen() {
  const token = useAuthToken()
  const download = usePrivateDownload()
  return async (storageId, filename='document') => {
    if (!token) throw new Error('Please sign in again to open this document.')
    const tab = window.open('', '_blank')
    try {
      const base = siteBase()
      const response = await fetch(`${base}/files/private?storageId=${encodeURIComponent(storageId)}`,{headers:{Authorization:`Bearer ${token}`}})
      if (!response.ok) throw new Error('This document is unavailable or your access has ended.')
      const url = URL.createObjectURL(await response.blob())
      if (tab) { tab.location.href = url; setTimeout(() => URL.revokeObjectURL(url), 120_000) }
      else { URL.revokeObjectURL(url); await download(storageId, filename) }
    } catch (error) { tab?.close(); throw error }
  }
}
