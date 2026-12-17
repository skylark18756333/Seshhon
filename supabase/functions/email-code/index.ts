// Cruzy email codes: a Supabase Edge Function that emails the 6-digit login codes (migration 0018).
//   POST { action: "setup", email: "you@example.com" } -> { sent: true, hint }   confirm a new login email
//   POST { action: "login" }                           -> { sent: true, hint }   a code for this login
//   POST { action: "recovery", username, code }        -> { sent: true, hint }   a copy of a new recovery code,
//        to the account's confirmed email (migration 0022). The code is checked against the stored hash first.
//   POST { action: "reset", email }                    -> { sent: true }         forgot password: a code to set a new
//        password (migration 0032), sent only if an account has confirmed this email. The answer is the same
//        either way, so it never shows whether an email has an account.
// The person's own sign-in token must be sent as "Authorization: Bearer ...". The database makes the code
// and keeps only its hash; this function just sends it. The email service key never leaves this function.
//
// Secrets (Edge Functions > Secrets):
//   BREVO_API_KEY or RESEND_API_KEY   one email service's API key
//   EMAIL_FROM                        the sender address that service has verified, e.g. no-reply@cruzy.au
//   EMAIL_REPLY_TO                    optional: where replies go (default support@cruzy.au)

import { layout, h1, p, small, codeBox, button, esc, textSignoff } from '../_shared/cruzy-email.ts';

declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (req: Request) => Promise<Response>): void };
const env = (name: string) => Deno.env.get(name);

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

function serviceHeaders(): Record<string, string> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY') || '';
  const h: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
  if (key.startsWith('eyJ')) h.Authorization = 'Bearer ' + key; // older JWT-style keys also go here
  return h;
}
async function db(fn: string, args: Record<string, unknown>): Promise<any> {
  const res = await fetch(env('SUPABASE_URL') + '/rest/v1/rpc/' + fn, { method: 'POST', headers: serviceHeaders(), body: JSON.stringify(args) });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) { const err = new Error((data && data.message) || 'Database call failed.'); (err as any).shown = true; throw err; }
  return data;
}
// Who is asking, and which sign-in: checked with Supabase Auth, never taken from the request body.
async function whoIs(req: Request): Promise<{ user: string; session: string | null } | null> {
  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const res = await fetch(env('SUPABASE_URL') + '/auth/v1/user', {
    headers: { apikey: env('SUPABASE_ANON_KEY') || env('SUPABASE_SERVICE_ROLE_KEY') || '', Authorization: auth }
  });
  if (!res.ok) return null;
  const user = await res.json();
  if (!user || !user.id) return null;
  // Supabase Auth accepted this token, so its session ID can be read straight from it.
  let session: string | null = null;
  try {
    const part = auth.slice(7).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(part + '==='.slice((part.length + 3) % 4)));
    if (claims.sub === user.id && typeof claims.session_id === 'string') session = claims.session_id;
  } catch (_) { /* no session ID */ }
  return { user: String(user.id), session };
}

// Each email uses Cruzy's shared look (../_shared/cruzy-email.ts) and has a plain-text copy.
function message(code: string, purpose: string, username = '', link = '') {
  // Confirm and login emails also carry a one-time "Verify me" link (0092); the code below it is the backup.
  const url = link ? 'https://cruzy.au/verify.html#' + link : '';
  const verify = (label: string) => url ? button(label, url) + small('Or type this code in the app:') : '';
  const verifyText = url ? '\n\nTap to verify: ' + url + '\n\nOr type this code in the app:' : '';
  const who = '<strong>' + esc(username) + '</strong>';
  if (purpose === 'recovery') {
    return {
      subject: 'Your Cruzy recovery code',
      text: 'Here\'s the recovery code for ' + username + '. Keep this email somewhere safe.\n\n' + code +
        '\n\nTo use it: on the Cruzy login screen tap Forgot your password?, then Use your recovery code. Each code works once, and you get a new one straight after.' +
        '\n\nIf you didn\'t make a Cruzy account, ignore this email.' + textSignoff,
      html: layout('Your Cruzy recovery code', 'Keep this somewhere safe. It gets you back in if you lose your password.',
        h1('Your recovery code') + p('Here\'s the recovery code for ' + who + '. Keep this email somewhere safe.') + codeBox(code) +
        p('<strong>To use it:</strong> on the Cruzy login screen tap <strong>Forgot your password?</strong>, then <strong>Use your recovery code</strong>. Each code works once, and you get a new one straight after.') +
        small('If you didn\'t make a Cruzy account, ignore this email.'))
    };
  }
  if (purpose === 'reset') {
    return {
      subject: 'Reset your Cruzy password',
      text: 'Someone asked to reset the password for ' + username + '. If that was you, type this code in Cruzy to choose a new one.\n\n' + code +
        '\n\nIt works for 15 minutes. Didn\'t ask for this? Your password hasn\'t changed and you don\'t need to do anything.' +
        '\n\nWe\'ll never ask for your password or codes by email, phone or message.' + textSignoff,
      html: layout('Reset your Cruzy password', 'Your code to choose a new password. It works for 15 minutes.',
        h1('Reset your password') + p('Someone asked to reset the password for ' + who + '. If that was you, type this code in Cruzy to choose a new one.') + codeBox(code) +
        small('It works for 15 minutes. Didn\'t ask for this? Your password hasn\'t changed and you don\'t need to do anything.') +
        small('We\'ll never ask for your password or codes by email, phone or message.'))
    };
  }
  if (purpose === 'setup') {
    const intro = 'Welcome to Cruzy. ' + (url ? 'Tap the button to link this email to your account' : 'Type this code in the app to link this email to your account') + '. We\'ll use it for login codes and to help you get back in if you forget your password.';
    const outro = 'It works for 10 minutes. If you didn\'t sign up for Cruzy, ignore this email and nothing will change.';
    return {
      subject: 'Confirm your email for Cruzy',
      text: intro + verifyText + '\n\n' + code + '\n\n' + outro + textSignoff,
      html: layout('Confirm your email for Cruzy', 'One quick tap and your email is linked to your Cruzy account.', h1('Confirm your email') + p(intro) + verify('Confirm my email') + codeBox(code) + small(outro))
    };
  }
  const outro = 'It works for 10 minutes. If you didn\'t just try to log in, ignore this email: nobody can get in without this code. It\'s a good idea to change your password in the app.';
  return {
    subject: 'Your Cruzy login code: ' + code,
    text: (url ? 'Tap to finish logging in to Cruzy.' : 'Type this code in Cruzy to finish logging in.') + verifyText + '\n\n' + code + '\n\n' + outro + textSignoff,
    html: layout('Your Cruzy login code', 'Tap to finish logging in, or type the code. It works for 10 minutes.',
      h1('Finish logging in') + p(url ? 'Tap the button to finish logging in to Cruzy. Only tap it if you\'re the one logging in.' : 'Type this code in Cruzy to finish logging in.') + verify('Yes, it\'s me') + codeBox(code) + small(outro))
  };
}
async function send(to: string, code: string, purpose: string, username = '', link = ''): Promise<void> {
  const from = env('EMAIL_FROM') || '';
  const replyTo = env('EMAIL_REPLY_TO') || 'support@cruzy.au';
  const m = message(code, purpose, username, link);
  let res: Response;
  if (env('BREVO_API_KEY')) {
    res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': env('BREVO_API_KEY')!, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { name: 'Cruzy', email: from }, replyTo: { email: replyTo }, to: [{ email: to }], subject: m.subject, textContent: m.text, htmlContent: m.html })
    });
  } else {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env('RESEND_API_KEY'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'Cruzy <' + from + '>', reply_to: replyTo, to: [to], subject: m.subject, text: m.text, html: m.html })
    });
  }
  if (!res.ok) throw new Error('Email service said ' + res.status + ': ' + (await res.text()).slice(0, 200));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });   // a 204 can't have a body
  if (req.method !== 'POST') return reply(405, { message: 'Use POST.' });
  if (!(env('BREVO_API_KEY') || env('RESEND_API_KEY')) || !env('EMAIL_FROM')) {
    return reply(503, { message: 'Email codes aren\'t set up yet. Try again later.' });
  }
  try {
    const who = await whoIs(req);
    if (!who) return reply(401, { message: 'Sign in first.' });
    const body = await req.json().catch(() => ({}));
    const hint = (email: string) => { const [name, domain] = String(email).split('@'); return name.slice(0, 1) + '•••@' + domain; };
    if (body.action === 'recovery') {
      if (typeof body.username !== 'string' || typeof body.code !== 'string' || body.code.length > 40) return reply(400, { message: 'Which recovery code?' });
      const target = await db('two_step_recovery_target', { p_user: who.user, p_username: body.username, p_code: body.code });
      await send(target.email, body.code.trim().toUpperCase(), 'recovery', body.username.trim().toLowerCase());
      return reply(200, { sent: true, hint: hint(target.email) });
    }
    if (body.action === 'reset') {
      if (typeof body.email !== 'string' || body.email.length > 254) return reply(400, { message: 'Enter a real email address.' });
      const made = await db('reset_make_code', { p_email: body.email });
      for (const s of made.sends || []) await send(s.email, s.code, 'reset', s.username);
      return reply(200, { sent: true });
    }
    const purpose = body.action === 'setup' ? 'setup' : body.action === 'login' ? 'login' : null;
    if (!purpose) return reply(400, { message: 'Which code?' });
    if (purpose === 'setup' && (typeof body.email !== 'string' || body.email.length > 254)) return reply(400, { message: 'Enter a real email address.' });
    const made = await db('two_step_make_code', { p_user: who.user, p_session: who.session, p_purpose: purpose, p_email: purpose === 'setup' ? body.email : null });
    await send(made.email, made.code, purpose, '', made.link || '');
    return reply(200, { sent: true, hint: hint(made.email) });
  } catch (e) {
    console.error(e);
    return reply(400, { message: (e as any).shown ? (e as Error).message : 'The email could not be sent. Try again soon.' });
  }
});
