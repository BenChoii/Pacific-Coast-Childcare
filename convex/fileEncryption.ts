import { ConvexError } from 'convex/values'
// A Convex storage ID can be used to construct a public storage URL. Private
// objects therefore contain ciphertext, even when a previously authorized user
// retained the ID. Only the authenticated HTTP service decrypts their contents.
const MAGIC = new TextEncoder().encode('MITTEN-PRIVATE-1\n')
const IV_LENGTH = 12
const MAX_STORED_BYTES = 8 * 1024 * 1024 + 512

// Convex storage.get returns a one-use stream-backed Blob. Its arrayBuffer()
// consumes that stream; hashing an original after sealing it must use an
// independent, bounded in-memory Blob rather than re-read the stored stream.
export async function materializePrivateBlob(blob: Blob): Promise<Blob> {
  if (!Number.isSafeInteger(blob.size) || blob.size < 1 || blob.size > MAX_STORED_BYTES) throw new Error('Private file exceeds the supported 8 MiB size limit.')
  const bytes = await blob.arrayBuffer()
  if (bytes.byteLength !== blob.size) throw new Error('Private file could not be read completely.')
  return new Blob([bytes], { type: blob.type })
}

async function key() {
  const encoded=process.env.PRIVATE_FILES_KEY
  if(!encoded) throw new ConvexError('Private uploads are temporarily unavailable. Contact Mitten support.')
  let bytes:Uint8Array
  try {bytes=Uint8Array.from(atob(encoded.trim()),c=>c.charCodeAt(0))} catch {throw new Error('Private file encryption is not configured.')}
  if(bytes.length!==32)throw new Error('Private file encryption is not configured.')
  return await crypto.subtle.importKey('raw',new Uint8Array(bytes).buffer,{name:'AES-GCM'},false,['encrypt','decrypt'])
}
export async function isPrivateBlob(blob:Blob) {
  const prefix=new Uint8Array(await blob.slice(0,MAGIC.length).arrayBuffer())
  return prefix.length===MAGIC.length && prefix.every((byte,index)=>byte===MAGIC[index])
}
// Seals bytes that are already in memory. Convex runs the upload action under a
// 64 MB ceiling, so this keeps to one working copy (header + file) plus the
// ciphertext, instead of re-wrapping the file in a Blob and re-reading it at
// every step. That repeated copying ran photo uploads out of memory.
export async function sealPrivateBytes(bytes:Uint8Array,mimeType:string):Promise<Blob> {
  if(bytes.length<1||bytes.length>MAX_STORED_BYTES)throw new Error('Private file exceeds the supported 8 MiB size limit.')
  if(bytes.length>=MAGIC.length&&MAGIC.every((byte,index)=>bytes[index]===byte))return new Blob([bytes as BlobPart],{type:mimeType})
  const cryptoKey=await key()
  const header=new TextEncoder().encode((mimeType||'application/octet-stream')+'\n')
  const plain=new Uint8Array(header.length+bytes.length);plain.set(header);plain.set(bytes,header.length)
  const iv=crypto.getRandomValues(new Uint8Array(IV_LENGTH))
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:MAGIC},cryptoKey,plain)
  return new Blob([MAGIC,iv,encrypted],{type:'application/octet-stream'})
}
export async function sealPrivateBlob(blob:Blob):Promise<Blob> {
  blob = await materializePrivateBlob(blob)
  return sealPrivateBytes(new Uint8Array(await blob.arrayBuffer()),blob.type)
}
export async function openPrivateBlob(blob:Blob,fallbackMime='application/octet-stream'):Promise<Blob> {
  blob = await materializePrivateBlob(blob)
  // Legacy objects are readable only behind the same authorization gate until
  // the bounded migration has copied, verified and revoked their old URLs.
  if(!await isPrivateBlob(blob))return blob
  const bytes=new Uint8Array(await blob.arrayBuffer())
  if(bytes.length<=MAGIC.length+IV_LENGTH)throw new Error('Private file is damaged.')
  const plain=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(MAGIC.length,MAGIC.length+IV_LENGTH),additionalData:MAGIC},await key(),bytes.slice(MAGIC.length+IV_LENGTH)))
  const separator=plain.indexOf(10)
  if(separator<1||separator>200)throw new Error('Private file is damaged.')
  const mime=new TextDecoder().decode(plain.slice(0,separator))
  return new Blob([plain.slice(separator+1)],{type:/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(mime)?mime:fallbackMime})
}
