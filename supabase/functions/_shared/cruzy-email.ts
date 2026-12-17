// Cruzy's email look, shared by email-code and invoice-email: a black Neon Night header with the CRUZY
// wordmark over the red, amber and green bars, a clean card, a big code box, a "Cheers" sign-off and the
// slogan in the footer. Tables and inline styles so Gmail, Outlook and phones all show it, with dark-mode
// overrides for mail apps set to dark.

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const INK = '#111114', MUTED = '#6B6B73', LINE = '#E6E2DA';

export const esc = (t: unknown) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const h1 = (t: string) => '<h1 style="margin:0 0 14px;font:700 24px/1.25 ' + FONT + ';color:' + INK + ';letter-spacing:-0.3px" class="cz-ink">' + t + '</h1>';
export const p = (t: string) => '<p style="margin:0 0 16px;font:16px/1.55 ' + FONT + ';color:' + INK + '" class="cz-ink">' + t + '</p>';
export const small = (t: string) => '<p style="margin:0 0 12px;font:13px/1.5 ' + FONT + ';color:' + MUTED + '" class="cz-muted">' + t + '</p>';

// The big, easy-to-copy code.
export const codeBox = (code: string) =>
  '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:6px 0 22px"><tr>' +
  '<td align="center" bgcolor="#050506" style="background:#050506;border-radius:14px;padding:22px 12px;border:1px solid #23252C">' +
  '<div style="font:700 34px/1 \'SFMono-Regular\',Menlo,Consolas,\'Courier New\',monospace;color:#FFFFFF;letter-spacing:8px;mso-line-height-rule:exactly">' + esc(code) + '</div>' +
  '</td></tr></table>';

// Label / value rows, e.g. an invoice summary.
export const rows = (items: [string, string, boolean?][]) =>
  '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 22px;border-top:1px solid ' + LINE + '">' +
  items.map(([k, v, strong]) =>
    '<tr><td style="padding:10px 0;border-bottom:1px solid ' + LINE + ';font:14px/1.4 ' + FONT + ';color:' + MUTED + '" class="cz-muted cz-line">' + esc(k) + '</td>' +
    '<td align="right" style="padding:10px 0;border-bottom:1px solid ' + LINE + ';font:' + (strong ? '700 ' : '') + '14px/1.4 ' + FONT + ';color:' + INK + '" class="cz-ink cz-line">' + esc(v) + '</td></tr>').join('') +
  '</table>';

export const button = (label: string, href: string) =>
  '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 22px"><tr>' +
  '<td bgcolor="#050506" style="background:#050506;border-radius:999px" class="cz-btn">' +
  '<a href="' + esc(href) + '" style="display:inline-block;padding:13px 26px;font:700 15px/1 ' + FONT + ';color:#FFFFFF;text-decoration:none;border-radius:999px">' + esc(label) + '</a>' +
  '</td></tr></table>';

const bar = (c: string, last = false) =>
  '<td width="24" height="6" bgcolor="' + c + '" style="background:' + c + ';border-radius:3px;font-size:0;line-height:0">&nbsp;</td>' +
  (last ? '' : '<td width="5" style="font-size:0;line-height:0">&nbsp;</td>');

// The whole email. preview = the grey line mail apps show under the subject.
export function layout(title: string, preview: string, body: string): string {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>' + esc(title) + '</title>' +
    '<style>body{margin:0;padding:0;-webkit-text-size-adjust:100%}a{color:' + INK + '}' +
    '@media (max-width:620px){.cz-pad{padding:26px 22px !important}.cz-wrap{width:100% !important}}' +
    '@media (prefers-color-scheme:dark){.cz-page{background:#0B0B0D !important}.cz-card{background:#16171B !important;border-color:#26282E !important}' +
    '.cz-ink{color:#F5F6F8 !important}.cz-muted{color:#9B9EA8 !important}.cz-ink a,.cz-muted a{color:#7CF3FF !important}.cz-btn{background:#7CF3FF !important}.cz-btn a{color:#050506 !important}.cz-line{border-color:#2A2C33 !important}}' +
    '[data-ogsc] .cz-ink{color:#F5F6F8 !important}[data-ogsc] .cz-muted{color:#9B9EA8 !important}</style></head>' +
    '<body style="margin:0;padding:0;background:#F4F2EE" class="cz-page">' +
    '<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">' + esc(preview) + '&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F4F2EE" style="background:#F4F2EE" class="cz-page"><tr><td align="center" style="padding:24px 12px">' +
    '<table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" class="cz-wrap" style="width:560px;max-width:560px">' +
    // Header: CRUZY over the three status bars.
    '<tr><td align="center" bgcolor="#050506" style="background:#050506;border-radius:18px 18px 0 0;padding:26px 32px 22px" class="cz-pad">' +
    '<div style="font:800 26px/1 Montserrat,' + FONT + ';letter-spacing:6px;color:#FFFFFF;padding-left:6px">CRUZY</div>' +
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:10px auto 0"><tr>' + bar('#F0524B') + bar('#F5C542') + bar('#3DDC84', true) + '</tr></table>' +
    '</td></tr>' +
    // Card.
    '<tr><td bgcolor="#FFFFFF" style="background:#FFFFFF;border:1px solid ' + LINE + ';border-top:0;border-radius:0 0 18px 18px;padding:32px" class="cz-card cz-pad">' + body +
    '<p style="margin:8px 0 0;font:16px/1.55 ' + FONT + ';color:' + INK + '" class="cz-ink">Cheers,<br><strong>The Cruzy team</strong></p>' +
    '</td></tr>' +
    // Footer.
    '<tr><td align="center" style="padding:22px 20px 8px">' +
    '<p style="margin:0 0 8px;font:italic 14px/1.4 ' + FONT + ';color:' + MUTED + '" class="cz-muted">Want off the apps? Cruzy makes it cruisy.</p>' +
    '<p style="margin:0 0 8px;font:12px/1.6 ' + FONT + ';color:' + MUTED + '" class="cz-muted">Questions? Write to <a href="mailto:support@cruzy.au" style="color:' + MUTED + '">support@cruzy.au</a>. This inbox doesn\'t read replies.<br>' +
    '<a href="https://cruzy.au" style="color:' + MUTED + '">cruzy.au</a> &middot; Cruzy is for people aged 18 and over.</p>' +
    '</td></tr></table></td></tr></table></body></html>';
}

// Plain-text copy that goes with every email.
export const textSignoff = '\n\nCheers,\nThe Cruzy team\n\nWant off the apps? Cruzy makes it cruisy.\nQuestions? Write to support@cruzy.au\nhttps://cruzy.au';
