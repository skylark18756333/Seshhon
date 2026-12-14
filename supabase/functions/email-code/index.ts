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

// Email-safe Cruzy header: "CRUZY" in spaced bold caps over three small red, amber and green bars.
function wrap(body: string): string {
  const bar = (c: string) => '<td width="22" height="6" style="background:' + c + ';border-radius:3px;font-size:0;line-height:0">&nbsp;</td><td width="5" style="font-size:0">&nbsp;</td>';
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;margin:0 auto;font-family:Arial,Helvetica,sans-serif">' +
    '<tr><td align="center" bgcolor="#050506" style="background:#050506;padding:22px 16px 18px;border-radius:12px 12px 0 0">' +
    '<div style="font-family:Montserrat,Arial,Helvetica,sans-serif;font-weight:800;font-size:26px;letter-spacing:5px;color:#FFFFFF;padding-left:5px">CRUZY</div>' +
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:10px auto 0"><tr>' + bar('#F0524B') + bar('#F5C542') + bar('#3DDC84').replace(/<td width="5"[^>]*>&nbsp;<\/td>$/, '') + '</tr></table>' +
    '</td></tr><tr><td bgcolor="#FFFFFF" style="background:#FFFFFF;border-radius:0 0 12px 12px;padding:20px 18px;color:#111114;font-size:15px;line-height:1.5">' + body + '</td></tr></table>';
}

function message(code: string, purpose: string, username = '') {
  if (purpose === 'recovery') {
    const intro = 'Here is your Cruzy recovery code for the username ' + username + '. Keep this email somewhere safe.';
    const outro = 'If you forget your password, go to cruzy.au, tap Log in, then Forgot your password?, then Use your recovery code, and enter this code. ' +
      'Each code works once, and you get a new one after using it. If you didn\'t make a Cruzy account, ignore this email.';
    return {
      subject: 'Your Cruzy recovery code',
      text: intro + '\n\n' + code + '\n\n' + outro + '\n\nhttps://cruzy.au',
      html: wrap('<p>' + intro + '</p><p style="font-size:24px;font-weight:700;letter-spacing:2px">' + code + '</p><p>' + outro + '</p><p><a href="https://cruzy.au">cruzy.au</a></p>')
    };
  }
  if (purpose === 'reset') {
    const intro = 'Someone asked to reset the password for the Cruzy username ' + username + '. Type this code in Cruzy to choose a new password:';
    const outro = 'It works for 15 minutes. If this wasn\'t you, ignore this email: your password stays the same.';
    return {
      subject: 'Reset your Cruzy password',
      text: intro + '\n\n' + code + '\n\n' + outro + '\n\nhttps://cruzy.au',
      html: wrap('<p>' + intro + '</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">' + code + '</p><p>' + outro + '</p><p><a href="https://cruzy.au">cruzy.au</a></p>')
    };
  }
  const subject = purpose === 'setup' ? 'Confirm your email for Cruzy' : 'Your Cruzy login code';
  const intro = purpose === 'setup' ? 'Type this code in Cruzy to confirm your email:' : 'Type this code in Cruzy to finish logging in:';
  const outro = 'It works for 10 minutes. If this wasn\'t you, ignore this email. Nobody can log in without this code.';
  return {
    subject,
    text: intro + '\n\n' + code + '\n\n' + outro + '\n\nhttps://cruzy.au',
    html: wrap('<p>' + intro + '</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">' + code + '</p><p>' + outro + '</p><p><a href="https://cruzy.au">cruzy.au</a></p>')
  };
}
async function send(to: string, code: string, purpose: string, username = ''): Promise<void> {
  const from = env('EMAIL_FROM') || '';
  const replyTo = env('EMAIL_REPLY_TO') || 'support@cruzy.au';
  const m = message(code, purpose, username);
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
    await send(made.email, made.code, purpose);
    return reply(200, { sent: true, hint: hint(made.email) });
  } catch (e) {
    console.error(e);
    return reply(400, { message: (e as any).shown ? (e as Error).message : 'The email could not be sent. Try again soon.' });
  }
});
