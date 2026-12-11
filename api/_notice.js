// Renders one family notification email as plain text and simple, mobile-friendly HTML.
const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function renderNotice({ facility, heading, lines, ctaLabel, ctaUrl }) {
  const text = [heading, '', ...lines, '', `${ctaLabel}:`, ctaUrl, '', `You are receiving this because ${facility} uses Mitten to keep families informed.`, 'You can choose which emails you get under Me > Notifications in the app.'].join('\n')
  const html = `<!doctype html><html><body style="margin:0;background:#f3f6fb;padding:24px 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1f2f46">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:20px;overflow:hidden;border:1px solid #e2e8f2">
<tr><td style="background:#2f6bb5;padding:16px 24px;color:#ffffff;font-size:14px;font-weight:700;letter-spacing:.2px">${esc(facility)}</td></tr>
<tr><td style="padding:28px 24px 8px"><h1 style="margin:0;font-size:22px;line-height:1.3;color:#1f2f46">${esc(heading)}</h1></td></tr>
<tr><td style="padding:8px 24px 4px">${lines.map(line => `<p style="margin:0 0 12px;font-size:16px;line-height:1.5;color:#3a4a63">${esc(line)}</p>`).join('')}</td></tr>
<tr><td style="padding:12px 24px 28px"><a href="${esc(ctaUrl)}" style="display:inline-block;background:#2f6bb5;color:#ffffff;text-decoration:none;font-weight:700;font-size:16px;padding:14px 24px;border-radius:14px">${esc(ctaLabel)}</a></td></tr>
<tr><td style="padding:16px 24px;background:#f8fafc;border-top:1px solid #e2e8f2;font-size:12px;line-height:1.5;color:#6b7a90">You are receiving this because ${esc(facility)} uses Mitten to keep families informed. Choose which emails you get under Me &rsaquo; Notifications in the app.</td></tr>
</table></td></tr></table></body></html>`
  return { text, html }
}
