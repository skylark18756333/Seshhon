// The venue side, end to end, against a local test database (never the real one): Cruzy staff make a venue account,
// the venue logs in on a computer, lists an event and a deal, Cruzy approves them, a customer sees them and uses the
// deal code, and the venue confirms it. Screenshots go in the folder given (default: venue-screens).
// Run: node tools/live/venue-account.mjs [folder]   (needs PostgreSQL 15+ and Playwright's Chromium)
import { chromium } from 'playwright';
import { spawn, execSync } from 'node:child_process';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '../..');
const API = 'http://127.0.0.1:54350', WEB_PORT = 54351;
let dealsOn = true;
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok   ' + m); } else { fail++; console.log('  FAIL ' + m); } };

// 1. throwaway database with the real migrations
const copy = fs.mkdtempSync('/tmp/sb-live-');
execSync(`cp -r ${root}/supabase ${copy}/ && chmod -R a+rX ${copy} && chmod a+rx ${copy}`);
const setup = execSync(`ONLY_SETUP=1 bash ${copy}/supabase/tests/run.sh`, { encoding: 'utf8' });
const [, sock, dbPort] = setup.match(/socket dir (\S+) port (\d+)/);
// 20 extra venues about 3 km out, so the sesh vote list has to pick the nearest few.
execSync(`psql -X -q -h ${sock} -p ${dbPort} -U postgres -c "insert into public.venues (name, kind, lat, lng) select 'Filler ' || g, 'Bar', -31.9523 + 0.027, 115.8613 + g * 0.0005 from generate_series(1, 20) g"`);
console.log('database ready');

// 2. the stand-in for Supabase's web address, and a static server for docs/
const api = spawn('node', [path.join(here, 'fake-supabase.mjs'), sock, dbPort, '54350'], { stdio: 'inherit' });
const web = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p === '/config.js') { res.setHeader('Content-Type', 'text/javascript'); // Serve the real docs/config.js, only swapping the address and key, so a misnamed setting is caught here.
    return res.end(fs.readFileSync(path.join(root, 'docs/config.js'), 'utf8').replace(/url: '[^']*'/, `url: '${API}'`).replace(/key: '[^']*'/, "key: 'test-anon-key'").replace(/pollMs: \d+/, 'pollMs: 600, chatPollMs: 500').replace(/deals: (true|false)/, 'deals: ' + dealsOn).replace(/captchaSiteKey: '[^']*'/, "captchaSiteKey: 'test-site-key'").replace(/googleRatings: (true|false)/, 'googleRatings: true')); }
  const f = path.join(root, 'docs', p === '/' ? 'index.html' : p);
  if (f === path.join(root, 'docs/index.html')) { // The security policy must allow the real Supabase address; here it is swapped for the stand-in.
    const html = fs.readFileSync(f, 'utf8'), live = fs.readFileSync(path.join(root, 'docs/config.js'), 'utf8').match(/url: '([^']*)'/)[1];
    if (!html.includes('connect-src ' + live + ';')) { res.statusCode = 500; return res.end('index.html connect-src does not match config.js url ' + live); }
    res.setHeader('Content-Type', 'text/html'); return res.end(html.replace('connect-src ' + live + ';', 'connect-src ' + API + ';'));
  }
  if (!f.startsWith(path.join(root, 'docs')) || !fs.existsSync(f)) { res.statusCode = 404; return res.end(); }
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
  res.setHeader('Content-Type', types[path.extname(f)] || 'application/octet-stream'); res.end(fs.readFileSync(f));
}).listen(WEB_PORT);
await new Promise((r) => setTimeout(r, 800));

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/opt/pw-browsers/chromium' });
const consoleErrors = [];
const tile = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');   // stand-in map tile
// The site opens on Log in (sign up is one tap away): these open the one wanted, whichever is showing.
async function toJoin(p) { await p.page.locator('#join, #login, #name').first().waitFor(); if (!(await p.page.locator('#name').count())) await p.page.getByRole('button', { name: 'Sign up', exact: true }).first().click(); await p.page.locator('#name').waitFor(); }
async function toLogin(p) { await p.page.locator('#join, #login').first().waitFor(); if (!(await p.page.locator('#login').count())) await p.page.getByRole('button', { name: 'I already have an account', exact: true }).first().click(); await p.page.locator('#login').waitFor(); }
async function phone(name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, timezoneId: 'Australia/Perth' });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  // A pretend Cloudflare Turnstile at the real address (so the security policy is tested too). Like the real one,
  // it hands out a one-time token a moment after it appears, and a new one after a reset.
  await ctx.route(/challenges\.cloudflare\.com\/turnstile/, (r) => r.fulfill({ contentType: 'text/javascript', body: `(() => {
    const w = {}; let n = 0, k = 0;
    const issue = (id) => setTimeout(() => { const x = w[id]; if (x && x.el.isConnected) x.opts.callback('fake-ts-' + Date.now() + '-' + (++k)); }, 150);
    window.turnstile = {
      render(el, opts) { if (!el.isConnected) throw new Error('turnstile: box not on the page'); const id = 'w' + (++n); w[id] = { el, opts }; el.innerHTML = '<div class="fake-turnstile">Human check</div>'; issue(id); return id; },
      reset(id) { if (!w[id]) throw new Error('turnstile: unknown widget'); issue(id); },
      remove(id) { delete w[id]; }
    };
  })();` }));
  await ctx.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ contentType: 'image/png', body: tile }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => consoleErrors.push(name + ': ' + e.message));
  page.on('console', (m) => { if (/Content Security Policy/.test(m.text())) consoleErrors.push(name + ': ' + m.text()); });
  return { name, ctx, page };
}
const text = (p) => p.page.locator('body').innerText();
const has = async (p, s, t = 4000) => { try { await p.page.waitForFunction((x) => document.body.innerText.toLowerCase().includes(x.toLowerCase()), s, { timeout: t }); return true; } catch { return false; } };
const gone = async (p, s, t = 4000) => { try { await p.page.waitForFunction((x) => !document.body.innerText.toLowerCase().includes(x.toLowerCase()), s, { timeout: t }); return true; } catch { return false; } };
const lastEmail = () => fetch('http://127.0.0.1:54350/__fake/last-email', { method: 'POST', headers: { apikey: 'test-anon-key' } }).then((r) => r.json());
// The 6-digit code an authenticator app shows for a base32 secret, `ahead` 30-second steps from now (RFC 6238).
function totp(secret, ahead = 0) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = '';
  for (const ch of secret.replace(/\s/g, '')) bits += A.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + ahead));
  const h = crypto.createHmac('sha1', key).update(msg).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, '0');
}
const tap = (p, label) => p.page.getByRole('button', { name: label, exact: true }).first().click();
async function signUp(p, name, link) {
  await p.page.goto(`http://127.0.0.1:${WEB_PORT}/${link || ''}`);
  await toJoin(p); await p.page.fill('#name', name);
  await p.page.fill('#dob', '1995-04-12');
  await p.page.fill('#join-user', name.toLowerCase().replace(/[^a-z0-9_]/g, '') + '_live');
  await p.page.fill('#join-pass', 'longenough1');
  await p.page.fill('#join-email', name.toLowerCase().replace(/[^a-z0-9_]/g, '') + '@example.com');
  await tap(p, 'Get started');
  await has(p, 'Confirm your email'); await tap(p, 'Later');   // email codes are checked in full for Ana and Fay
  await has(p, 'Your status');
  await skipTour(p);
}
async function skipTour(p) {   // the walkthrough opens after every sign-up
  try { await p.page.locator('.tour-skip').click({ timeout: 4000 }); await p.page.locator('.tour').waitFor({ state: 'detached', timeout: 4000 }); } catch {}
}
async function tab(p, t) {
  await (t === 'You' ? p.page.locator('button.profile-btn') : p.page.locator(`nav button:has-text("${t}")`)).click();
  if (t === 'You') await openSettings(p);
}
// Settings are drop-down sections. The checks open them all, as a person would tap each title.
async function openSettings(p) {
  await p.page.waitForSelector('details.set');
  await p.page.evaluate(() => document.querySelectorAll('details.set:not([open]) > summary').forEach((s) => s.click()));
}   // You is the profile button at the top right
async function inviteOf(p) { await tab(p, 'You'); await has(p, 'invite=Q', 1); await p.page.waitForTimeout(800); await tap(p, 'Send your invite link'); await p.page.waitForFunction(() => /invite=Q/.test((document.getElementById('invite-link') || {}).innerText || '')); const l = await p.page.locator('#invite-link').innerText(); return l.slice(l.indexOf('?')); }

const shots = path.resolve(process.argv[2] || 'venue-screens');
fs.mkdirSync(shots, { recursive: true });
const sql = (q) => execSync(`psql -X -q -tA -h ${sock} -p ${dbPort} -U postgres -d postgres`, { input: q, encoding: 'utf8' }).trim();
const shot = (p, name) => p.page.screenshot({ path: path.join(shots, name + '.png'), fullPage: true });
async function computer(name) {   // venue accounts are run from a computer
  const p = await phone(name);
  await p.page.setViewportSize({ width: 1280, height: 800 });
  return p;
}
const navTo = async (p, label) => { await p.page.locator(`nav button:has-text("${label}"), aside button:has-text("${label}")`).first().click(); await p.page.waitForTimeout(300); };

try {
  // 1. Cruzy staff make the venue and its account (the same steps as Admin > Accounts > Create an account).
  const VENUE = 'b0000000-0000-4000-8000-0000000000aa';
  sql(`insert into public.venues (id, name, kind, lat, lng, opening_hours, hours_source) values ('${VENUE}', 'Test Venue Bar', 'Bar', -31.9530, 115.8590, 'Mo-Su 12:00-23:59', 'staff');`);
  sql(`do $$ declare uid uuid := gen_random_uuid(); mail text := public.login_email('test_venue'); begin
    insert into auth.users (id, email, encrypted_password, email_confirmed_at, is_anonymous, raw_app_meta_data, created_at, updated_at)
    values (uid, mail, extensions.crypt('venuepass123', extensions.gen_salt('bf', 4)), now(), false, '{}'::jsonb, now(), now());
    insert into public.profiles (id, name, adult_confirmed_at) values (uid, 'Venue', now());
    insert into public.account_logins (user_id, username, recovery_hash) values (uid, 'test_venue', 'x');
    insert into private.roles (user_id, role) values (uid, 'venue');
    insert into public.venue_staff (venue_id, user_id) values ('${VENUE}', uid);
  end $$;`);

  console.log('Venue logs in');
  const ven = await computer('Venue');
  await ven.page.goto(`http://127.0.0.1:${WEB_PORT}/`);
  await toLogin(ven);
  const asVenue = ven.page.locator('[data-act="login-as"][data-v="venue"]');
  ok(await asVenue.count() === 1, 'the login page has an "Are you a venue?" link');
  if (await asVenue.count()) await asVenue.click();
  ok(await has(ven, 'Venue log in'), 'it switches to the venue log in');
  await shot(ven, '01-venue-login');
  await ven.page.fill('#login-user', 'test_venue'); await ven.page.fill('#login-pass', 'venuepass123');
  await ven.page.locator('#login-btn').click();
  ok(await has(ven, 'Venue account', 8000) && await has(ven, 'Test Venue Bar'), 'the venue lands on its own venue page');
  await shot(ven, '02-venue-home');
  ok(await has(ven, 'Mo-Su 12:00-23:59'), 'the home page shows its opening hours');

  console.log('Venue lists an event');
  await navTo(ven, 'Events');
  ok(await has(ven, 'Nothing listed yet'), 'Events starts empty');
  await tap(ven, 'Add an event');
  await ven.page.fill('#deal-title', 'Test trivia night');
  await ven.page.fill('#deal-start', '19:00'); await ven.page.fill('#deal-end', '22:00');
  await shot(ven, '03-add-event');
  await tap(ven, 'Save');
  ok(await has(ven, 'Test trivia night') && await has(ven, 'Waiting for Cruzy to check it'), 'a new event waits for Cruzy to approve it');
  await shot(ven, '04-event-in-review');

  console.log('Venue lists a deal');
  await navTo(ven, 'Deals');
  await tap(ven, 'Add a deal');
  await ven.page.fill('#deal-title', 'Half price drinks all night');
  await ven.page.selectOption('#deal-type', 'Drinks');
  await ven.page.check('#deal-alcohol');
  await ven.page.fill('#deal-discount', '50');
  await ven.page.fill('#deal-start', '17:00'); await ven.page.fill('#deal-end', '21:00');
  await tap(ven, 'Save');
  ok(await has(ven, 'WA liquor rules') && await has(ven, 'at most'), 'an alcohol deal breaking the WA rules is refused with a reason: ' + (await ven.page.locator('#deal-form .error').innerText().catch(() => 'no error shown')));
  await shot(ven, '05-deal-refused');
  await ven.page.uncheck('#deal-alcohol');
  await ven.page.selectOption('#deal-type', 'Food');
  await ven.page.fill('#deal-title', 'Test deal: free chips with any main');
  await ven.page.fill('#deal-discount', '');
  await ven.page.fill('#deal-start', '00:00'); await ven.page.fill('#deal-end', '23:59');   // running now, whenever the test runs
  await tap(ven, 'Save');
  ok(await has(ven, 'Test deal: free chips') && await has(ven, 'Waiting for Cruzy to check it'), 'a food deal saves and waits for approval');
  await shot(ven, '06-deal-in-review');

  console.log('Cruzy approves them');
  const waiting = Number(sql(`select count(*) from public.deals where venue_id = '${VENUE}' and in_review`));
  ok(waiting === 2, 'both show up in the review queue: ' + waiting);
  sql(`update public.deals set active = coalesce(want_active, true), in_review = false, want_active = null where venue_id = '${VENUE}' and in_review`);
  await ven.page.reload(); await navTo(ven, 'Deals');
  ok(await gone(ven, 'Waiting for Cruzy to check it'), 'once approved the venue no longer sees "waiting"');

  console.log('A customer sees them');
  const cus = await phone('Cus');
  await signUp(cus, 'Cus');
  await tab(cus, 'Events');
  ok(await has(cus, 'Test trivia night'), 'the venue\'s event shows on the customer Events tab');
  await shot(cus, '07-customer-events');
  // A customer asks for a code for the deal (as the Use deal button does), and the venue confirms it at the bar.
  const cusId = sql(`select id from public.profiles where name = 'Cus'`);
  const code = sql(`begin; select set_config('request.jwt.claim.sub', '${cusId}', true); set local role authenticated;
    select (public.request_deal_code((select id from public.deals where venue_id = '${VENUE}' and type <> 'Events'))).code; commit;`).split('\n').pop();
  ok(/^SESH-\d{4}$/.test(code), 'the customer gets a deal code: ' + code);
  await navTo(ven, 'Deals');
  if (await ven.page.locator('#staff-code').count()) {
    await ven.page.fill('#staff-code', 'SESH-0000'); await tap(ven, 'Confirm code');
    ok(await has(ven, 'not valid'), 'a wrong code is refused');
    await ven.page.fill('#staff-code', code.toLowerCase()); await tap(ven, 'Confirm code');
    ok(await has(ven, 'Code confirmed'), 'the venue confirms the code, even typed in lower case: ' + (await ven.page.locator('#staff-error').innerText().catch(() => '')));
    await ven.page.reload(); await navTo(ven, 'Deals');
    ok(await has(ven, 'Used tonight: 1'), 'and the deal says it was used once tonight');
    await shot(ven, '09-code-confirmed');
  } else ok(false, 'the Deals page has a box to confirm codes');

  console.log('Venue pauses the deal and changes hours');
  await navTo(ven, 'Deals');
  await ven.page.locator('.card', { hasText: 'free chips' }).getByRole('button', { name: 'Pause' }).click();
  ok(await has(ven, 'Paused. Customers can\'t see it.'), 'pausing hides the deal');
  ok(sql(`select in_review from public.deals where venue_id = '${VENUE}' and title like 'Test deal%'`) === 'f', 'pausing does not send it back for review');
  await navTo(ven, 'Venue');
  await tap(ven, 'See your public page and change hours');
  ok(await has(ven, 'You work here') || await has(ven, 'hours'), 'the public page has a box to change hours');
  await shot(ven, '10-public-page');

  console.log('Stats and invoices');
  await navTo(ven, 'Stats');
  ok(await has(ven, 'Last 7 nights') || await has(ven, 'Stats aren'), 'Stats loads');
  await shot(ven, '11-stats');
  await navTo(ven, 'Invoices');
  ok(!(await has(ven, 'error', 1000)), 'Invoices loads without an error');
  await shot(ven, '12-invoices');

  console.log('On a phone-sized screen');
  await ven.page.setViewportSize({ width: 390, height: 780 }); await navTo(ven, 'Venue');
  const overflow = await ven.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  ok(!overflow, 'the venue pages fit a phone screen with no sideways scrolling');
  await shot(ven, '13-venue-phone');
} catch (e) {
  fail++; console.log('  FAIL crashed: ' + e.message.split('\n')[0] + '\n' + String(e.stack).split('\n').filter((l) => l.includes('venue-account')).join('\n'));
}
if (consoleErrors.length) { fail++; console.log('  FAIL page errors:\n    ' + consoleErrors.join('\n    ')); }
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close(); api.kill(); web.close();
process.exit(fail ? 1 : 0);
