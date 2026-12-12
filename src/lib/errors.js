// What a person should read when a save fails. The server sends readable text as
// ConvexError data; anything else arrives wrapped in request IDs and "Server
// Error", which means nothing to a parent or educator, so show the fallback.
export const errorText = (error, fallback) => {
  if (typeof error?.data === 'string') return error.data
  const message = String(error?.message || '')
  // Only pass on a full sentence someone wrote for people ("Choose a PDF."), never
  // browser or server plumbing such as "Failed to fetch".
  if (/Server Error|Uncaught|\[CONVEX|Request ID/i.test(message) || !/^[A-Z][^\n]*[.!?]$/.test(message)) return fallback
  return message
}
