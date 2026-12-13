// Cruzy weekly venue stats email (migration 0086). pg_cron pokes this every Monday 9 am Perth with
// { secret } from private.weekly_config; the secret is checked by the database, not here.
// Deploy with verify_jwt off (the cron call has no sign-in). Counts only: nobody is named.
//
// Secrets (Edge Functions > Secrets): RESEND_API_KEY or BREVO_API_KEY, and EMAIL_FROM (e.g. no-reply@cruzy.au).
// Until those are set it sends nothing and leaves every venue to try again next week.

declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (req: Request) => Promise<Response>): void };
const env = (name: string) => Deno.env.get(name);
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function serviceHeaders(): Record<string, string> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY') || '';
  const h: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
  if (key.startsWith('eyJ')) h.Authorization = 'Bearer ' + key;
  return h;
}
async function db(fn: string, args: Record<string, unknown>): Promise<any> {
  const res = await fetch(env('SUPABASE_URL') + '/rest/v1/rpc/' + fn, { method: 'POST', headers: serviceHeaders(), body: JSON.stringify(args) });
  const text = await res.text();
  if (!res.ok) throw new Error('Database said ' + res.status);
  return text ? JSON.parse(text) : null;
}
const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

type Row = { venue_id: string; name: string; email: string; views: number; views_before: number; picks: number; votes: number; stops: number; event_saves: number; event_opens: number };

function message(r: Row) {
  const diff = Number(r.views) - Number(r.views_before);
  const lines: [string, number, string][] = [
    ['Listing views', r.views, (diff >= 0 ? '+' : '') + diff + ' on the week before'],
    ['Catch-ups that picked you', r.picks, ''],
    ['Catch-ups that voted on you', r.votes, ''],
    ['Added to a catch-up map', r.stops, ''],
    ['Your events opened', r.event_opens, ''],
    ['Your events saved to calendars', r.event_saves, '']
  ];
  const subject = 'Your week on Cruzy: ' + r.views + ' listing views';
  const text = 'Hi ' + r.name + ',\n\nHere is your week on Cruzy.\n\n' + lines.map((l) => l[0] + ': ' + l[1] + (l[2] ? ' (' + l[2] + ')' : '')).join('\n') +
    '\n\nCounts only. Cruzy never shares who, and never keeps anyone\'s location.\nSee more, post events or change this email at https://cruzy.au\n\nThe Cruzy team';
  const html = '<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#111"><h2 style="margin:0 0 4px">Your week on Cruzy</h2><p style="color:#555;margin:0 0 16px">' + esc(r.name) + '</p>' +
    '<table style="width:100%;border-collapse:collapse">' + lines.map((l) => '<tr><td style="padding:8px 0;border-bottom:1px solid #eee">' + l[0] + (l[2] ? '<div style="color:#888;font-size:12px">' + l[2] + '</div>' : '') +
      '</td><td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right;font-size:20px;font-weight:bold">' + Number(l[1]) + '</td></tr>').join('') + '</table>' +
    '<p style="color:#888;font-size:12px">Counts only. Cruzy never shares who, and never keeps anyone\'s location.</p>' +
    '<p><a href="https://cruzy.au" style="color:#111">Open your venue page</a> to post events, change your listing or turn this email off.</p></div>';
  return { subject, text, html };
}

async function send(to: string, m: { subject: string; text: string; html: string }) {
  const from = env('EMAIL_FROM') || '';
  const res = env('BREVO_API_KEY')
    ? await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': env('BREVO_API_KEY')!, 'Content-Type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: { name: 'Cruzy', email: from }, to: [{ email: to }], subject: m.subject, textContent: m.text, htmlContent: m.html }) })
    : await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + env('RESEND_API_KEY'), 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: 'Cruzy <' + from + '>', to: [to], subject: m.subject, text: m.text, html: m.html }) });
  if (!res.ok) throw new Error('Email service said ' + res.status);
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return reply(405, { message: 'Use POST.' });
  const body = await req.json().catch(() => ({}));
  const secret = String((body as any).secret || '');
  let rows: Row[];
  try { rows = (await db('venue_weekly_batch', { p_secret: secret })) || []; } catch { return reply(403, { message: 'Not allowed.' }); }
  if (!(env('BREVO_API_KEY') || env('RESEND_API_KEY')) || !env('EMAIL_FROM')) return reply(200, { sent: 0, waiting: rows.length, note: 'Email sending is not set up yet.' });
  const done: string[] = [];
  for (const r of rows) {
    try { await send(r.email, message(r)); done.push(r.venue_id); } catch (_) { /* try again next week */ }
  }
  if (done.length) await db('venue_weekly_sent', { p_secret: secret, p_venues: done });
  return reply(200, { sent: done.length, failed: rows.length - done.length });
});
