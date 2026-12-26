const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const SITE_URL = 'https://obuy.com.ng';

export function absoluteBroadcastUrl(url) {
  if (!url) return '';
  return url.startsWith('/') ? SITE_URL + url : url;
}

export function renderBroadcastEmail({ title, body, url = '', buttonLabel = '' }) {
  const link = absoluteBroadcastUrl(url);
  const label = buttonLabel || 'Visit oBuy';
  const paragraphs = String(body)
    .split(/\n{2,}/)
    .map((p) => '<p class="obuy-text" style="margin:0 0 12px;font-size:15px;line-height:1.55;color:#334155;overflow-wrap:anywhere;word-break:break-word;">' + escapeHtml(p).replace(/\n/g, '<br>') + '</p>')
    .join('');

  const button = link
    ? '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0 0;border-collapse:separate;"><tr><td bgcolor="#ea580c" style="background-color:#ea580c;border-radius:10px;"><a href="' + escapeHtml(link) + '" style="display:inline-block;padding:11px 20px;border-radius:10px;background-color:#ea580c;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;line-height:1.3;">' + escapeHtml(label) + '</a></td></tr></table>'
    : '';

  const previewText = String(body).replace(/\s+/g, ' ').trim();
  const preheader = '<div class="obuy-preheader" style="display:none;font-size:1px;line-height:1px;color:#ffffff;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">' +
    escapeHtml(previewText) + '&#847;&zwnj;&nbsp;'.repeat(150) + '</div>';

  const html = '<!DOCTYPE html>' +
    '<html lang="en"><head><meta charset="UTF-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="color-scheme" content="light dark">' +
    '<meta name="supported-color-schemes" content="light dark">' +
    '<title>' + escapeHtml(title) + '</title>' +
    '<style>' +
    ':root{color-scheme:light dark;supported-color-schemes:light dark;}' +
    '@media only screen and (max-width:480px){.obuy-content{padding:16px !important;}.obuy-title{font-size:21px !important;}}' +
    '@media (prefers-color-scheme:dark){' +
    '.obuy-card{background-color:#18181b !important;border-color:#3f3f46 !important;}' +
    '.obuy-brand{color:#fb923c !important;}' +
    '.obuy-title{color:#fafafa !important;}' +
    '.obuy-text{color:#d4d4d8 !important;}' +
    '}' +
    '[data-ogsb] .obuy-card{background-color:#18181b !important;border-color:#3f3f46 !important;}' +
    '[data-ogsc] .obuy-brand{color:#fb923c !important;}' +
    '[data-ogsc] .obuy-title{color:#fafafa !important;}' +
    '[data-ogsc] .obuy-text{color:#d4d4d8 !important;}' +
    '</style></head>' +
    '<body style="margin:0;padding:0;background-color:transparent;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">' +
    preheader +
    '<table role="presentation" class="obuy-card" align="center" width="97%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:97%;max-width:600px;margin:6px auto;border-collapse:separate;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:14px;text-align:left;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">' +
    '<tr><td class="obuy-content" style="padding:20px 24px;">' +
    '<div class="obuy-brand" style="margin:0 0 12px;font-size:18px;line-height:1.2;font-weight:800;color:#ea580c;">oBuy</div>' +
    '<h1 class="obuy-title" style="margin:0 0 12px;font-size:22px;line-height:1.25;font-weight:700;color:#0f172a;overflow-wrap:anywhere;word-break:break-word;">' + escapeHtml(title) + '</h1>' +
    paragraphs + button +
    '</td></tr></table></body></html>';

  const text = [title, body, link ? label + ': ' + link : ''].filter(Boolean).join('\n\n');
  return { html, text };
}
