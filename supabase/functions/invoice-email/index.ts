// Cruzy invoice email: emails a PDF copy of a sent invoice to the venue, with Cruzy's accounts inbox copied in (0068).
//   POST { id: "<invoice id>" } -> { sent: true, to: ["venue@example.com"], accounts: "accounts@cruzy.au" }
// Only Cruzy staff can call it: the invoice is read with the caller's own sign-in token, and the database
// (admin_invoice_email) refuses anyone who isn't an admin. The website calls it straight after "Send to venue",
// and from "Email a copy" on any sent invoice. The database copy stays the record; the email is the second copy.
//
// Secrets (Edge Functions > Secrets), the same ones the email-code function uses:
//   BREVO_API_KEY or RESEND_API_KEY   one email service's API key
//   EMAIL_FROM                        the sender address that service has verified, e.g. no-reply@cruzy.au

import { layout, h1, p, small, rows, button, esc, textSignoff } from '../_shared/cruzy-email.ts';
import { PDFDocument, StandardFonts, rgb } from 'https://esm.sh/pdf-lib@1.17.1';

declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (req: Request) => Promise<Response>): void };
const env = (name: string) => Deno.env.get(name);

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// Calls a database function as the person who called this function, so the database's own admin check applies.
async function db(auth: string, fn: string, args: Record<string, unknown>): Promise<any> {
  const res = await fetch(env('SUPABASE_URL') + '/rest/v1/rpc/' + fn, {
    method: 'POST',
    headers: { apikey: env('SUPABASE_ANON_KEY') || '', Authorization: auth, 'Content-Type': 'application/json' },
    body: JSON.stringify(args)
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) { const err = new Error((data && data.message) || 'Database call failed.'); (err as any).shown = true; throw err; }
  return data;
}

const money = (c: number) => '$' + (Number(c || 0) / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (d: string | null) => d ? new Date(String(d).length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : '-';
// The built-in PDF font only knows Western European letters; anything else becomes '?'.
const safe = (t: unknown) => String(t ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?');

async function invoicePdf(i: any): Promise<Uint8Array> {
  const s = i.issuer || {}, tax = !!s.gst_registered;
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);   // A4
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const grey = rgb(0.4, 0.4, 0.4);
  let y = 790;
  const text = (t: unknown, x: number, size = 10, f = font, colour = rgb(0, 0, 0)) => page.drawText(safe(t), { x, y, size, font: f, color: colour });
  const right = (t: unknown, xr: number, size = 10, f = font) => { const v = safe(t); page.drawText(v, { x: xr - f.widthOfTextAtSize(v, size), y, size, font: f }); };
  const lines = (t: unknown, max: number) => {   // simple word wrap
    const out: string[] = [];
    for (const para of safe(t).split('\n')) {
      let line = '';
      for (const w of para.split(' ')) { const next = line ? line + ' ' + w : w; if (font.widthOfTextAtSize(next, 10) > max && line) { out.push(line); line = w; } else line = next; }
      out.push(line);
    }
    return out;
  };

  text(tax ? 'Tax invoice' : 'Invoice', 50, 22, bold);
  right(s.business_name || 'Cruzy', 545, 11, bold);
  y -= 18; text(i.number || '', 50, 11);
  right(s.abn ? 'ABN ' + s.abn : 'ABN to come', 545);
  if (s.address) { y -= 13; right(s.address, 545); }
  if (s.email) { y -= 13; right(s.email, 545); }

  y -= 40; text('Bill to', 50, 9, font, grey); text('Issued', 330, 9, font, grey); text('Due', 430, 9, font, grey);
  y -= 14; text(i.venue_name, 50, 11, bold); text(day(i.issued_on), 330); text(day(i.due_on), 430);
  for (const l of lines(i.bill_to, 260)) { y -= 13; text(l, 50); }

  y -= 34; text('Description', 50, 9, bold); text('Qty', 330, 9, bold); text('Price', 380, 9, bold); right('Amount', 545, 9, bold);
  y -= 6; page.drawLine({ start: { x: 50, y }, end: { x: 545, y }, thickness: 0.5, color: grey });
  for (const x of i.items || []) {
    const desc = lines(x.text, 260);
    y -= 16; text(desc[0], 50); text(x.qty, 330); text(money(x.cents), 380); right(money(Math.round(x.qty * x.cents)), 545);
    for (const more of desc.slice(1)) { y -= 13; text(more, 50); }
  }
  y -= 8; page.drawLine({ start: { x: 50, y }, end: { x: 545, y }, thickness: 0.5, color: grey });
  y -= 16; text('Subtotal', 380); right(money(i.subtotal_cents), 545);
  if (tax) { y -= 15; text('GST (10%)', 380); right(money(i.gst_cents), 545); }
  y -= 17; text(tax ? 'Total incl. GST' : 'Total', 380, 11, bold); right(money(i.total_cents), 545, 11, bold);
  if (i.paid_cents) { y -= 15; text('Paid', 380); right(money(i.paid_cents), 545); y -= 15; text('Still owing', 380, 10, bold); right(money(i.owing_cents), 545, 10, bold); }
  if (!tax) { y -= 22; text('No GST has been charged.', 50, 9, font, grey); }
  if (i.notes) { y -= 10; for (const l of lines(i.notes, 495)) { y -= 13; text(l, 50); } }
  if (i.status === 'void') { y -= 24; text('VOID: ' + (i.void_reason || '') + '. Nothing to pay.', 50, 11, bold); }
  if (i.status === 'sent') {
    y -= 30; text('How to pay', 50, 11, bold);
    y -= 15; text('Bank transfer to ' + (s.business_name || 'Cruzy') + (s.bank_name ? ', ' + s.bank_name : ''), 50);
    y -= 13; text('BSB ' + (s.bsb || 'to come') + '   Account ' + (s.account_no || 'to come'), 50);
    y -= 13; text('Reference: ' + (i.number || ''), 50, 10, bold);
  }
  y = 40; text('Keep this invoice for your records. Questions: ' + (s.email || 'support@cruzy.au'), 50, 8, font, grey);
  return await pdf.save();
}

function base64(bytes: Uint8Array): string {
  let bin = '';
  for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
  return btoa(bin);
}

async function send(to: string[], cc: string, subject: string, body: string, html: string, file: string, pdf: string): Promise<void> {
  const from = env('EMAIL_FROM') || '';
  let res: Response;
  if (env('BREVO_API_KEY')) {
    res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': env('BREVO_API_KEY')!, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { name: 'Cruzy', email: from }, to: to.map((email) => ({ email })), ...(cc ? { cc: [{ email: cc }] } : {}),
        subject, textContent: body, htmlContent: html, attachment: [{ name: file, content: pdf }] })
    });
  } else {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env('RESEND_API_KEY'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'Cruzy <' + from + '>', to, ...(cc ? { cc: [cc] } : {}), subject, text: body, html, attachments: [{ filename: file, content: pdf }] })
    });
  }
  if (!res.ok) throw new Error('Email service said ' + res.status + ': ' + (await res.text()).slice(0, 200));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return reply(405, { message: 'Use POST.' });
  if (!(env('BREVO_API_KEY') || env('RESEND_API_KEY')) || !env('EMAIL_FROM')) return reply(503, { message: 'Email isn\'t set up yet. The invoice is saved; email it later.' });
  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return reply(401, { message: 'Sign in first.' });
  try {
    const body = await req.json().catch(() => ({}));
    if (typeof body.id !== 'string' || body.id.length > 40) return reply(400, { message: 'Which invoice?' });
    const i = await db(auth, 'admin_invoice_email', { p_id: body.id });
    const venue: string[] = (i.to || []).filter((e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
    const accounts: string = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(i.accounts || '') ? i.accounts : '';
    const to = venue.length ? venue : accounts ? [accounts] : [];
    if (!to.length) return reply(400, { message: 'No email address for this venue. Add one on the invoice or in Business details.' });
    const s = i.issuer || {};
    const subject = (i.status === 'void' ? 'Voided: ' : '') + (s.gst_registered ? 'Tax invoice ' : 'Invoice ') + i.number + ' from ' + (s.business_name || 'Cruzy');
    const support = s.email || 'support@cruzy.au';
    const intro = i.status === 'void' ? 'Invoice ' + i.number + ' has been voided, so there is nothing to pay. A copy is attached for your records.'
      : i.status === 'paid' ? 'Your invoice ' + i.number + ' for ' + money(i.total_cents) + ' is attached and has been paid in full. Thank you.'
      : 'Thanks for being part of Cruzy. Your ' + (s.gst_registered ? 'tax ' : '') + 'invoice is attached as a PDF, with bank details and the payment reference.';
    const pay = i.status === 'sent' ? 'Pay by bank transfer to BSB ' + (s.bsb || 'to come') + ', account ' + (s.account_no || 'to come') + ', using ' + i.number + ' as the reference.' : '';
    const text = 'Hi ' + i.venue_name + ',\n\n' + intro + (pay ? '\n\n' + pay : '') +
      '\n\nYou can also see it any time on cruzy.au, under Invoices.\n\nQuestions about this invoice? Write to ' + support + '.' + textSignoff;
    const summary: [string, string, boolean?][] = [['Invoice', i.number], ['Due', day(i.due_on)], [s.gst_registered ? 'Total incl. GST' : 'Total', money(i.total_cents), true]];
    if (i.paid_cents) summary.push(['Still owing', money(i.owing_cents), true]);
    const html = layout(subject, (s.gst_registered ? 'Tax invoice ' : 'Invoice ') + i.number + ', ' + money(i.total_cents) + (i.status === 'sent' ? ', due ' + day(i.due_on) : '') + '.',
      h1(esc(subject.replace(/ from .*$/, ''))) + p('Hi ' + esc(i.venue_name) + ',') + p(esc(intro)) + (i.status === 'void' ? '' : rows(summary)) +
      button('See it on cruzy.au', 'https://cruzy.au/') +
      small((i.status === 'sent' ? 'Please use <strong>' + esc(i.number) + '</strong> as the payment reference. BSB ' + esc(s.bsb || 'to come') + ', account ' + esc(s.account_no || 'to come') + '. ' : '') +
        'Questions about this invoice? Write to <a href="mailto:' + esc(support) + '">' + esc(support) + '</a>.'));
    const pdf = base64(await invoicePdf(i));
    await send(to, venue.length && accounts && !venue.includes(accounts) ? accounts : '', subject, text, html, i.number + '.pdf', pdf);
    const sentTo = to.concat(venue.length && accounts ? [accounts] : []).join(', ');
    await db(auth, 'admin_invoice_emailed', { p_id: body.id, p_to: sentTo });
    return reply(200, { sent: true, to, accounts });
  } catch (e) {
    console.error(e);
    return reply(400, { message: (e as any).shown ? (e as Error).message : 'The email could not be sent. Try again soon.' });
  }
});
