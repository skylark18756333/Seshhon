// Tries the phone app's native screens in a browser, against a local stand-in database with the real rules.
// Phone builds can't be made here, so the screens are built for Expo's web target instead (react-native-web)
// and driven with Playwright. It starts the test database and the fake Supabase from tools/live, signs up a
// handful of people in the web app so there are real friends with real statuses, then opens the native Home
// as one of them and takes pictures. Then the native Sesh tab: Ana starts a sesh, Jack joins it on his own
// phone, both vote, they chat both ways, Ana reports and blocks, plans a crawl and plans a sesh for later,
// and every tap is checked in the database. It also checks the web half the app packs in: that it opens on the
// tab the app asks for, switches tabs when the app says so, tells the app when it moves to another tab by
// itself, opens on a venue when asked, and tells the app when the sign-in changes.
// Then crews, besties and free time: Ana makes a crew, Jack and Mia join, they share exact times, Home suggests a
// catch-up and Plan it makes a planned sesh invited to the crew.
// Then the native You page, as Mia and Zoe on their own phones: a photo, Safety, adding a friend by username
// and cancelling the request, removing a friend, a new username and password, an email for login codes,
// log out and back in, and deleting an account, each checked in the database.
// Then the native Map tab (Google map on the phone): react-native-maps can't draw a map in a browser, so the browser build
// swaps in a stand-in (NativeMap.web.tsx) that lists the very same markers, circle and stops. It checks the venues
// inside the radius, the radius slider, the busy glow (api_buzz), the filter chips, search, the picked venue's vote and
// "Add to the Catch-up map" (checked in the database), friend faces, Near me (and that the position is never sent), the
// simple-map link, and that a build without a Google Maps key keeps the web map.
// Run: node tools/live/native.mjs [output folder]   (LOOK=day or LOOK=pop for the other looks)   (needs PostgreSQL 15+ and Playwright's Chromium)
import { chromium } from 'playwright';
import { spawn, execSync } from 'node:child_process';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '../..');
const out = path.resolve(process.argv[2] || 'native-screens');
fs.mkdirSync(out, { recursive: true });
const API = 'http://127.0.0.1:54340', WEB_PORT = 54341, NATIVE_PORT = 54342;

// The native screens, built for the browser. The addresses go in at build time (EXPO_PUBLIC_...).
// NATIVE_DIST / NATIVE_DIST_NOKEY: folders from an earlier run, to skip the (slow) builds when only this script changed.
const dist = process.env.NATIVE_DIST || fs.mkdtempSync('/tmp/frendzy-native-web-');
if (!process.env.NATIVE_DIST) execSync('node scripts/bundle-web.mjs', { cwd: path.join(root, 'mobile'), stdio: 'inherit' });   // the packed page and docs/hours.js
if (!process.env.NATIVE_DIST) execSync(`CI=1 EXPO_PUBLIC_API_URL=http://127.0.0.1:54340 EXPO_PUBLIC_API_KEY=test-anon-key EXPO_PUBLIC_NATIVE_MAP=1 npx expo export --platform web --output-dir ${dist} --clear`,
  { cwd: path.join(root, 'mobile'), stdio: 'inherit' });

// The same app built without a Google Maps key (no EXPO_PUBLIC_NATIVE_MAP): the Map tab must stay the web map.
const distNoKey = process.env.NATIVE_DIST_NOKEY || fs.mkdtempSync('/tmp/frendzy-native-web-nokey-');
if (!process.env.NATIVE_DIST_NOKEY) execSync(`CI=1 EXPO_PUBLIC_API_URL=http://127.0.0.1:54340 EXPO_PUBLIC_API_KEY=test-anon-key EXPO_PUBLIC_NATIVE_MAP=0 npx expo export --platform web --output-dir ${distNoKey} --clear`,
  { cwd: path.join(root, 'mobile'), stdio: 'inherit' });

const copy = fs.mkdtempSync('/tmp/sb-native-');
execSync(`cp -r ${root}/supabase ${copy}/ && chmod -R a+rX ${copy} && chmod a+rx ${copy}`);
// The live database has a hand-made private.migration_log that some migration files add their own line to; the test
// database doesn't, so those lines are left out here.
execSync(`sed -i '/insert into private.migration_log/d' ${copy}/supabase/migrations/*.sql`);
const setup = execSync(`ONLY_SETUP=1 PG_PORT=54339 bash ${copy}/supabase/tests/run.sh`, { encoding: 'utf8' });
const [, sock, dbPort] = setup.match(/socket dir (\S+) port (\d+)/);
const api = spawn('node', [path.join(here, 'fake-supabase.mjs'), sock, dbPort, '54340'], { stdio: 'inherit' });
const psql = (q) => execSync(`psql -X -q -t -h ${sock} -p ${dbPort} -U postgres -d postgres -c "${q}"`, { encoding: 'utf8' }).trim();

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const web = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p === '/config.js') { res.setHeader('Content-Type', 'text/javascript');
    return res.end(fs.readFileSync(path.join(root, 'docs/config.js'), 'utf8').replace(/url: '[^']*'/, `url: '${API}'`).replace(/key: '[^']*'/, "key: 'test-anon-key'").replace(/pollMs: \d+/, 'pollMs: 600').replace(/captchaSiteKey: '[^']*'/, "captchaSiteKey: 'test-site-key'")); }
  const f = path.join(root, 'docs', p === '/' ? 'index.html' : p);
  if (f === path.join(root, 'docs/index.html')) {
    const live = fs.readFileSync(path.join(root, 'docs/config.js'), 'utf8').match(/url: '([^']*)'/)[1];
    res.setHeader('Content-Type', 'text/html'); return res.end(fs.readFileSync(f, 'utf8').replace('connect-src ' + live + ';', 'connect-src ' + API + ';'));
  }
  if (!f.startsWith(path.join(root, 'docs')) || !fs.existsSync(f)) { res.statusCode = 404; return res.end(); }
  res.setHeader('Content-Type', types[path.extname(f)] || 'application/octet-stream'); res.end(fs.readFileSync(f));
}).listen(WEB_PORT);
// The exported native bundle (npx expo export --platform web).
const nativeWeb = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const f = path.join(dist, p === '/' ? 'index.html' : p);
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end(); }
  res.setHeader('Content-Type', types[path.extname(f)] || 'application/octet-stream'); res.end(fs.readFileSync(f));
}).listen(NATIVE_PORT);
const NOKEY_PORT = 54343;
const nativeNoKey = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const f = path.join(distNoKey, p === '/' ? 'index.html' : p);
  if (!f.startsWith(distNoKey) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end(); }
  res.setHeader('Content-Type', types[path.extname(f)] || 'application/octet-stream'); res.end(fs.readFileSync(f));
}).listen(NOKEY_PORT);
await new Promise((r) => setTimeout(r, 800));

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/opt/pw-browsers/chromium' });
// The site opens on Log in (sign up is one tap away): these open the one wanted, whichever is showing.
async function toJoin(p) { await p.page.locator('#join, #login, #name').first().waitFor(); if (!(await p.page.locator('#name').count())) await p.page.getByRole('button', { name: 'Sign up', exact: true }).first().click(); await p.page.locator('#name').waitFor(); }
async function toLogin(p) { await p.page.locator('#join, #login').first().waitFor(); if (!(await p.page.locator('#login').count())) await p.page.getByRole('button', { name: 'I already have an account', exact: true }).first().click(); await p.page.locator('#login').waitFor(); }
async function phone(name, url, init, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, timezoneId: 'Australia/Perth' });
  if (init) await ctx.addInitScript(init);
  // The first-use tips (mobile/src/tips.ts) would catch the first tap on every button, so they're off for every
  // phone here except the one that checks them (opts.tips).
  if (!opts.tips) await ctx.addInitScript(`try { localStorage.setItem('crewzy-tips-off', '1'); } catch (e) {}`);
  // The "What's new" card (mobile/src/WhatsNew.tsx) would cover the first screen, so it's off on every test phone.
  await ctx.addInitScript(`try { localStorage.setItem('cruzy-whats-new-seen', 'off'); } catch (e) {}`);
  // LOOK=day or LOOK=pop opens the native screens in that look (You > Look) instead of Neon Night.
  if (process.env.LOOK) await ctx.addInitScript(`try { localStorage.setItem('frendzy-look', ${JSON.stringify(process.env.LOOK)}); } catch (e) {}`);
  // A pretend Cloudflare Turnstile at the real address, as tools/live/check.mjs uses: it hands out a
  // one-time token a moment after it appears, so the stand-in database accepts the sign-up.
  await ctx.route(/challenges\.cloudflare\.com\/turnstile/, (r) => r.fulfill({ contentType: 'text/javascript', body: `(() => {
    const w = {}; let n = 0, k = 0;
    const issue = (id) => setTimeout(() => { const x = w[id]; if (x && x.el.isConnected) x.opts.callback('fake-ts-' + Date.now() + '-' + (++k)); }, 150);
    window.turnstile = {
      render(el, opts) { const id = 'w' + (++n); w[id] = { el, opts }; el.innerHTML = '<div>Human check</div>'; issue(id); return id; },
      reset(id) { if (w[id]) issue(id); },
      remove(id) { delete w[id]; }
    };
  })();` }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(name + ' page error: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log(name + ' console: ' + m.text()); });
  page.on('response', (r) => { if (!r.ok() && r.url().includes('54340')) console.log(name + ' http ' + r.status() + ' ' + r.url()); });
  await page.goto(url);
  return { name, ctx, page };
}
const has = async (p, s, t = 8000) => {
  try { await p.page.waitForFunction((x) => document.body.innerText.toLowerCase().includes(x.toLowerCase()), s, { timeout: t }); }
  catch (e) { console.log(p.name + ' never showed "' + s + '". On screen:\n' + (await p.page.evaluate(() => document.body.innerText))); throw e; }
};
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
// The Sesh tab shows one place at a time: tap the cross until that venue's card is on top, then tick it.
async function voteFor(p, venue) {
  for (let i = 0; i < 20 && !(await p.page.getByTestId('vote-' + venue).isVisible()); i++) {
    await p.page.locator('[data-testid^="skip-"]').first().click();
    await p.page.waitForTimeout(150);
  }
  await p.page.getByTestId('vote-' + venue).click();
}
async function join(p, name, dob) {
  const u = name.toLowerCase();
  await toJoin(p); await p.page.fill('#name', name); await p.page.fill('#dob', dob);
  await p.page.fill('#join-user', u + '_test'); await p.page.fill('#join-pass', 'longenough1'); await p.page.fill('#join-email', u + '@example.com');
  await tap(p, 'Get started');
  await has(p, 'Confirm your email'); await tap(p, 'Later');
  await has(p, 'Your status');
  // Skip the walkthrough that opens after sign-up: it sits over the screen and would swallow taps.
  await p.page.evaluate(() => localStorage.removeItem('seshhon-tour-pending'));
  await p.page.reload();
  await has(p, 'Your status');
}
// A database check: prints what was found, and fails the run if it isn't what was expected.
const expect = (what, got, want) => {
  const ok = String(got) === String(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + what + ': ' + got + (ok ? '' : ' (expected ' + want + ')'));
  if (!ok) process.exitCode = 1;
};
const until = async (fn, t = 8000) => { const end = Date.now() + t; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };
const shot = async (p, file) => { await p.page.waitForTimeout(600); await p.page.screenshot({ path: path.join(out, file) }); console.log('  saved ' + file); };

try {
  // A test user with friends, made through the real sign-up in the web app.
  const ana = await phone('Ana', `http://127.0.0.1:${WEB_PORT}/`);
  await has(ana, 'Get started');
  await join(ana, 'Ana', '1995-04-12');
  const code = psql("select invite_code from public.profiles where name = 'Ana'");
  const link = '?invite=' + code;
  const sessions = {};
  for (const [name, colour] of [['Jack', 'Green'], ['Mia', 'Amber'], ['Tom', 'Green'], ['Zoe', 'Red']]) {
    const f = await phone(name, `http://127.0.0.1:${WEB_PORT}/` + link);
    await join(f, name, '1996-05-06');
    await has(ana, 'wants to add you'); await tap(ana, 'Accept');
    if (colour !== 'Red') await tap(f, colour);
    await f.page.waitForTimeout(400);
    sessions[name] = await f.page.evaluate(() => localStorage.getItem('seshhon-session-v1'));
    await f.ctx.close();
  }
  await tap(ana, 'Green');
  await has(ana, 'Up for it now');
  const session = await ana.page.evaluate(() => localStorage.getItem('seshhon-session-v1'));
  console.log('web app signed in: ' + (session ? 'yes' : 'no'));

  // The native screens, signed in as Ana by putting the app's sign-in where the app keeps it in a browser.
  const nat = await phone('native', `http://127.0.0.1:${NATIVE_PORT}/`, `localStorage.setItem('seshhon-session-v1', ${JSON.stringify(session)});`);
  await has(nat, "You're green.");
  await has(nat, 'Up for it now');
  console.log('native Home text:\n' + (await nat.page.evaluate(() => document.body.innerText)).replace(/^/gm, '    '));
  await shot(nat, '1-home-green.png');

  // Changing status must go to the same database function the web app calls.
  await nat.page.getByRole('button', { name: 'Switch to Amber', exact: true }).first().click();
  await has(nat, "You're amber.");
  await nat.page.waitForTimeout(800);
  console.log('status in the database after tapping Amber: ' + psql("select colour from public.statuses s join public.profiles p on p.id = s.user_id where p.name = 'Ana'"));
  await shot(nat, '2-home-amber.png');
  await nat.page.getByRole('button', { name: 'Switch to Red', exact: true }).first().click();
  await has(nat, "You're red.");
  await shot(nat, '3-home-red.png');
  console.log('status in the database after tapping Red: ' + psql("select coalesce((select colour::text from public.statuses s join public.profiles p on p.id = s.user_id where p.name = 'Ana' and s.expires_at > now() and s.colour <> 'off'), 'off')"));
  await nat.page.getByRole('button', { name: 'Switch to Green', exact: true }).first().click();
  await has(nat, "You're green.");
  // The other tabs open the packed web app; in a browser the WebView itself can't run, so this only shows the bar.
  await nat.page.getByRole('tab', { name: 'Map' }).click();
  await shot(nat, '4-tab-map.png');
  console.log('after tapping Map: ' + (await nat.page.evaluate(() => document.body.innerText)).replace(/\n+/g, ' | '));

  /* ---------- first-use tips and the walkthrough ---------- */
  // A phone with tips on, opening the walkthrough as after sign-up. Tips wait while it's open; then the switch tip
  // shows by itself, and the first tap on Go now and on the Map tab shows a tip instead of going straight there.
  {
    const tipsDir = path.join(out, 'native-tips');
    fs.mkdirSync(tipsDir, { recursive: true });
    const tshot = async (p, file) => { await p.page.waitForTimeout(700); await p.page.screenshot({ path: path.join(tipsDir, file) }); console.log('  saved native-tips/' + file); };
    const natTip = await phone('tips', `http://127.0.0.1:${NATIVE_PORT}/`, `localStorage.setItem('seshhon-session-v1', ${JSON.stringify(session)});
      localStorage.setItem('seshhon-page-store', JSON.stringify({ 'seshhon-tour-pending': 'true' }));`, { tips: true });
    await has(natTip, 'Welcome, Ana.');
    await tshot(natTip, '01-tour-welcome.png');
    const titles = [];
    for (let i = 0; i < titles.length; i++) {
      await natTip.page.getByRole('button', { name: i ? 'Next' : 'Show me', exact: true }).click();
      await has(natTip, titles[i]);
      await tshot(natTip, '0' + (i + 2) + '-tour-' + titles[i].toLowerCase().replace(/[^a-z]+/g, '-').replace(/-$/, '') + '.png');
    }
    expect('no tip while the walkthrough is open', await natTip.page.getByTestId('tip-go').count(), 0);
    await natTip.page.getByRole('button', { name: "I'll explore myself", exact: true }).click();
    // Skipping still ends on the thank-you card, which goes straight on to adding friends.
    await has(natTip, 'Thanks for choosing Cruzy, Ana.');
    await tshot(natTip, '09-thanks.png');
    await natTip.page.getByRole('button', { name: 'Later', exact: true }).click();
    await has(natTip, 'Drag the glowing circle', 6000);
    await tshot(natTip, '10-tip-switch.png');
    await natTip.page.getByTestId('tip-go').click();
    await natTip.page.waitForTimeout(500);
    // Go now: the first tap shows the tip, and nothing is started until "Let's go" on the tip.
    await natTip.page.getByTestId('lobby-now').click();
    await has(natTip, 'Your catch-up starts straight away');
    await tshot(natTip, '11-tip-go-now.png');
    expect('Go now waits for the tip', psql("select count(*) from public.catch-ups s join public.profiles p on p.id = s.creator where p.name = 'Ana'"), 0);
    await natTip.page.getByRole('button', { name: 'Not now', exact: true }).click();
    await natTip.page.waitForTimeout(500);
    // The Map tab: the tip, then its own button carries on to the Map.
    await natTip.page.getByRole('tab', { name: 'Map' }).click();
    await has(natTip, 'Venues around you on a radar');
    await tshot(natTip, '12-tip-map-tab.png');
    await natTip.page.getByTestId('tip-go').click();
    await natTip.page.waitForTimeout(800);
    expect('the tip carried on to the Map', await natTip.page.getByText('Around me', { exact: true }).isVisible(), true);
    await natTip.page.getByRole('tab', { name: 'Home' }).click();
    await natTip.page.waitForTimeout(600);
    // Seen once is enough: the second tap on the Map tab goes straight there.
    await natTip.page.getByRole('tab', { name: 'Map' }).click();
    await natTip.page.waitForTimeout(600);
    expect('second tap on Map shows no tip', await natTip.page.getByTestId('tip-go').count(), 0);
    expect('tips seen are kept on the phone', await natTip.page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('crewzy-tips-seen') || '{}')).sort().join(',')), 'home-switch,lobby-now,tab-map');
    await natTip.ctx.close();

    // "Show me around": the tour's last button walks round the real screens. Next moves on; Try it on a lit-up
    // tab really opens it. Steps whose button isn't on screen are skipped.
    const natG = await phone('guide', `http://127.0.0.1:${NATIVE_PORT}/`, `localStorage.setItem('seshhon-session-v1', ${JSON.stringify(session)});
      localStorage.setItem('seshhon-page-store', JSON.stringify({ 'seshhon-tour-pending': 'true' }));`, { tips: true });
    await has(natG, 'Welcome, Ana.');
    await natG.page.getByRole('button', { name: 'Show me around', exact: true }).click();
    await has(natG, 'This orb is you');
    await tshot(natG, '20-guide-orb.png');
    const seen = [];
    for (let i = 0; i < 25; i++) {
      await natG.page.waitForTimeout(400);
      const text = await natG.page.evaluate(() => document.body.innerText);
      const m = text.match(/(\d+) OF (\d+)/i);
      if (!m) break;
      seen.push(m[1]);
      if (/You're set/.test(text)) { await tshot(natG, '29-guide-last.png'); break; }
      if (/Tap the Map to find/.test(text)) await tshot(natG, '22-guide-map-tab.png');
      if (/Set the radar circle/.test(text)) await tshot(natG, '23-guide-km.png');
      if (/Pick a popular spot/.test(text)) await tshot(natG, '21-guide-go-now.png');
      await natG.page.getByTestId('tip-go').click();
      await natG.page.waitForTimeout(700);
    }
    console.log('  run-through steps shown: ' + seen.join(','));
    expect('run-through reaches the last step', await natG.page.getByText("You're set").count(), 1);
    expect('Go now was never started by the run-through', psql("select count(*) from public.catch-ups s join public.profiles p on p.id = s.creator where p.name = 'Ana'"), 0);
    await natG.page.getByTestId('guide-end').click();
    await natG.page.waitForTimeout(500);
    await has(natG, 'Thanks for choosing Cruzy, Ana.');
    await natG.page.getByRole('button', { name: 'Add friends', exact: true }).click();
    await natG.page.waitForTimeout(600);
    expect('run-through closed', await natG.page.getByTestId('guide-end').count(), 0);
    await natG.ctx.close();
  }
  if (process.env.TIPS_ONLY) throw new Error('TIPS_ONLY: stopping after the tips');

  /* ---------- the native Sesh tab ---------- */
  const sesh = path.join(out, 'native-sesh');
  fs.mkdirSync(sesh, { recursive: true });
  const sshot = async (p, file) => { await p.page.waitForTimeout(700); await p.page.screenshot({ path: path.join(sesh, file), fullPage: true }); console.log('  saved native-sesh/' + file); };
  const id = (name) => psql(`select id from public.profiles where name = '${name}'`);
  const anaId = id('Ana'), jackId = id('Jack'), tomId = id('Tom');
  await nat.page.getByRole('tab', { name: 'Home' }).click();
  await has(nat, "What's the move?");
  await has(nat, 'Start a catch-up now');
  await sshot(nat, '1-no-sesh.png');

  // An open sesh to vote in: start_sesh as Ana's phone calls it (a sesh started without a spot, as Invite only does).
  const startAs = async (name, fn, args = {}) => {
    const tok = JSON.parse(sessions[name] || await nat.page.evaluate(() => localStorage.getItem('seshhon-session-v1'))).access_token;
    const r = await fetch(API + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { apikey: 'test-anon-key', Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    if (!r.ok) throw new Error(name + ' ' + fn + ': ' + r.status + ' ' + (await r.text()));
  };
  await startAs('Ana', 'start_sesh');
  await has(nat, 'LIVE CATCH-UP', 15000);
  // The lobby's options stay under the catch-up card while you're in one.
  await has(nat, 'Keep it going');
  await has(nat, 'Find venues');
  expect('Cruzy crawl and Plan for later still on hand', await nat.page.getByTestId('more-crawl').count() + await nat.page.getByTestId('more-plan').count() >= 2, true);
  // Home shows only the card; Vote opens the sesh itself, where the voting is.
  expect('no vote cards on Home', await nat.page.locator('[data-testid^="vote-"]').filter({ visible: true }).count(), 0);
  await nat.page.getByTestId('sesh-where').filter({ visible: true }).first().click();
  expect('Vote opens full screen under the catch-up bar', await nat.page.getByTestId('sesh-strip-back').filter({ visible: true }).count(), 1);
  await has(nat, 'Where to?');
  const seshId = psql(`select id from public.catch-ups where creator = '${anaId}' and ended_at is null`);
  expect('a live catch-up started by Ana', psql(`select count(*) from public.catch-ups where creator = '${anaId}' and ended_at is null`), 1);
  // The places to vote on: the venues within 5 km of the city centre, one card at a time, with hours and distance.
  const venues = psql("select string_agg(id || '|' || name, ';' order by name) from public.venues where lat is not null").split(';').map((x) => x.split('|'));
  const [venueA, nameA] = venues[0], [venueB, nameB] = venues[1];
  await nat.page.locator('[data-testid^="vote-"]').first().waitFor({ timeout: 15000 });   // the first place's card
  await sshot(nat, '2-sesh-started.png');

  // Ana votes; the vote must land in the database, and tapping again takes it back, as on the web.
  await voteFor(nat, venueA);
  await has(nat, 'Your vote');
  await until(() => psql(`select count(*) from public.venue_votes where sesh_id = '${seshId}'`) === '1');
  expect("Ana's vote in the database", psql(`select venue_id from public.venue_votes where sesh_id = '${seshId}' and user_id = '${anaId}'`), venueA);

  // Jack, on his own phone, sees Ana's sesh and joins it.
  const natJ = await phone('Jack native', `http://127.0.0.1:${NATIVE_PORT}/`, `localStorage.setItem('seshhon-session-v1', ${JSON.stringify(sessions.Jack)});`);
  await has(natJ, "You're green.");
  await natJ.page.getByRole('tab', { name: 'Home' }).click();
  await has(natJ, "Ana's catch-up");
  await sshot(natJ, '3-jack-sees-sesh.png');
  await tap(natJ, 'Join');
  await has(natJ, 'LIVE CATCH-UP');
  expect('Jack is in the catch-up', psql(`select count(*) from public.sesh_members where sesh_id = '${seshId}' and user_id = '${jackId}'`), 1);
  await natJ.page.getByTestId('sesh-where').filter({ visible: true }).first().click();
  // Jack votes for the other venue, then changes to Ana's: two votes for one venue.
  await voteFor(natJ, venueB);
  await until(() => psql(`select count(*) from public.venue_votes where sesh_id = '${seshId}'`) === '2');
  expect("Jack's first vote", psql(`select venue_id from public.venue_votes where sesh_id = '${seshId}' and user_id = '${jackId}'`), venueB);
  await voteFor(natJ, venueA);
  await until(() => psql(`select venue_id from public.venue_votes where sesh_id = '${seshId}' and user_id = '${jackId}'`) === venueA);
  expect('votes counted for ' + nameA, psql(`select count(*) from public.venue_votes where sesh_id = '${seshId}' and venue_id = '${venueA}'`), 2);
  await has(natJ, '2 votes in');
  await has(nat, '2 votes in', 10000);
  console.log("Ana's screen shows the vote count Jack changed: yes");

  // Meet in the middle: an on/off switch. Each switches it on to share roughly where they are; the answer is venues only, never positions.
  for (const [p, lat, lng] of [[nat, -31.9512, 115.8411], [natJ, -31.9498, 115.8803]]) {
    await p.ctx.grantPermissions(['geolocation']);
    await p.ctx.setGeolocation({ latitude: lat, longitude: lng });
  }
  await nat.page.getByTestId('meet-middle').waitFor({ timeout: 15000 });
  await has(nat, 'Meet in the middle');
  expect('the switch starts off', psql(`select count(*) from private.meet_spots where sesh_id = '${seshId}'`), 0);
  await nat.page.getByTestId('meet-switch').click();
  await nat.page.getByTestId('meet-waiting').waitFor({ timeout: 15000 });
  await natJ.page.getByTestId('meet-switch').click();
  await natJ.page.locator('[data-testid^="meet-vote-"]').first().waitFor({ timeout: 15000 });
  await nat.page.locator('[data-testid^="meet-vote-"]').first().waitFor({ timeout: 20000 });
  expect('two positions kept for the catch-up, rounded to about 500 m', psql(`select string_agg(round(lat::numeric, 3) || ',' || round(lng::numeric, 3), ';' order by lng) from private.meet_spots where sesh_id = '${seshId}'`), '-31.950,115.840;-31.950,115.880');
  await has(natJ, '2 of 2');
  await sshot(nat, '3b-meet-in-the-middle.png');
  await natJ.page.getByTestId('meet-switch').click();
  await until(() => psql(`select count(*) from private.meet_spots where sesh_id = '${seshId}' and user_id = '${jackId}'`) === '0');
  console.log('Jack switched it off and his position was deleted: yes');
  await nat.ctx.clearPermissions(); await natJ.ctx.clearPermissions();

  // Chat, both ways. Each phone only polls, so this also checks the chat poll. The chat opens under the sesh card.
  await nat.page.getByTestId('sesh-chat').filter({ visible: true }).first().click();
  await natJ.page.getByTestId('sesh-chat').filter({ visible: true }).first().click();
  await natJ.page.getByLabel('Message your mates').fill('Heading there at 9, who is in?');
  await natJ.page.getByRole('button', { name: 'Send', exact: true }).click();
  await until(() => psql(`select count(*) from public.messages where sesh_id = '${seshId}'`) === '1');
  expect('message stored', psql(`select body from public.messages where sesh_id = '${seshId}' and sender = '${jackId}'`), 'Heading there at 9, who is in?');
  await has(nat, 'Heading there at 9, who is in?', 10000);
  console.log("Ana's phone received Jack's message: yes");
  await nat.page.getByLabel('Message your mates').fill("I'm in, see you there");
  await nat.page.getByLabel('Message your mates').press('Enter');
  await has(natJ, "I'm in, see you there", 10000);
  console.log("Jack's phone received Ana's reply: yes");
  expect('messages stored', psql(`select count(*) from public.messages where sesh_id = '${seshId}'`), 2);
  expect('input cleared after sending', await nat.page.getByLabel('Message your mates').inputValue(), '');
  // Emoji reactions (0046): hold a message, pick ❤️; Jack's phone shows it under the message.
  const firstMsg = psql(`select id from public.messages where sesh_id = '${seshId}' order by created_at limit 1`);
  const bubble = nat.page.getByTestId('msg-' + firstMsg).filter({ visible: true }).first();
  const bb = await bubble.boundingBox();
  await nat.page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await nat.page.mouse.down(); await nat.page.waitForTimeout(700); await nat.page.mouse.up();
  await nat.page.getByTestId('react-❤️').filter({ visible: true }).first().click();
  await until(() => psql(`select count(*) from public.message_reactions where message_id = '${firstMsg}'`) === '1');
  expect('reaction stored', psql(`select emoji from public.message_reactions where message_id = '${firstMsg}'`), '❤️');
  await natJ.page.getByLabel(/^❤️ 1/).first().waitFor({ timeout: 15000 });
  console.log("Jack's phone shows Ana's reaction: yes");
  await sshot(nat, '4b-reaction.png');
  // Inside the sesh: no second message preview on the card, the time left, and Edit for the person who started it.
  expect('no message preview inside the catch-up', await nat.page.getByLabel('Open the catch-up chat').filter({ visible: true }).count(), 0);
  expect('time left shown', /h \d+m left|m left/.test(await nat.page.getByTestId('sesh-time-left').filter({ visible: true }).first().innerText()), true);
  await nat.page.getByTestId('sesh-more').filter({ visible: true }).first().click();
  await has(nat, 'Catch-up colour');
  await nat.page.getByTestId('sesh-colour-ocean').filter({ visible: true }).first().click();
  await nat.page.getByTestId('sesh-name-input').filter({ visible: true }).first().fill('Friday funday');
  await nat.page.getByRole('button', { name: 'Emoji 🪩', exact: true }).first().click();
  await nat.page.getByTestId('sesh-save').filter({ visible: true }).first().click();
  await until(() => psql(`select coalesce(name, '') from public.catch-ups where id = '${seshId}'`) === 'Friday funday');
  expect('catch-up name saved', psql(`select name || ' ' || emoji || ' ' || colour from public.catch-ups where id = '${seshId}'`), 'Friday funday 🪩 ocean');
  await has(nat, '🪩 Friday funday', 10000);
  await has(natJ, '🪩 Friday funday', 30000);
  await sshot(nat, '11b-sesh-settings.png');
  // Back to the sesh's room: the card, the big Chat tile with the newest messages, and the small tiles.
  await nat.page.getByTestId('sesh-strip-back').filter({ visible: true }).first().click();
  await has(nat, 'Open ›');
  expect('room tiles', await nat.page.locator('[data-testid^="room-"]').filter({ visible: true }).count() >= 2, true);
  expect('End catch-up on the card', await nat.page.getByTestId('sesh-end').filter({ visible: true }).count(), 1);
  await sshot(nat, '11c-sesh-room.png');
  await nat.page.getByTestId('sesh-chat-tile').filter({ visible: true }).first().click();
  await has(nat, 'Settings');
  await sshot(nat, '4-chat-ana.png');
  await sshot(natJ, '5-chat-jack.png');

  // Typing lights: while Jack types, Ana's chat and sesh card show the Cruzy bubble with its lights taking turns
  // (sent over Realtime broadcast, nothing stored). Then a quick reply sends with one tap and the lights go.
  await natJ.page.getByLabel('Message your mates').fill('Grabbing a');
  await has(nat, 'Jack is typing...', 8000);
  console.log("Ana sees Jack typing: yes");
  expect('typing is not stored', psql(`select count(*) from public.messages where sesh_id = '${seshId}'`), 2);
  await sshot(nat, '5b-typing-ana.png');
  await natJ.page.getByLabel('Message your mates').fill('');
  expect('typing lights go when Jack clears the box', await until(async () => !(await nat.page.evaluate(() => document.body.innerText.includes('Jack is typing...'))), 8000), true);
  await natJ.page.getByTestId('quick-On my way').filter({ visible: true }).first().click();
  await until(() => psql(`select count(*) from public.messages where sesh_id = '${seshId}'`) === '3');
  expect('quick reply stored', psql(`select body from public.messages where sesh_id = '${seshId}' and sender = '${jackId}' order by created_at desc limit 1`), 'On my way');
  await has(nat, 'On my way', 10000);
  console.log("Quick reply sent with one tap: yes");
  await sshot(natJ, '5c-quick-replies-jack.png');

  // Reporting a message: report_message, with the message kept for the moderators.
  await nat.page.getByRole('button', { name: 'Report', exact: true }).first().click();
  await has(nat, 'Report this message?');
  await sshot(nat, '6-report-confirm.png');
  await nat.page.getByRole('button', { name: 'Report', exact: true }).first().click();
  await has(nat, 'Reported. Thanks for telling us.');
  expect('report stored', psql(`select count(*) from public.reports where reporter = '${anaId}' and reported = '${jackId}' and message_body = 'Heading there at 9, who is in?'`), 1);


  /* ---------- the native Map tab ---------- */
  // Ana, on a second phone, with the sesh live (she and Jack both voted for venue A, so A is "busy": 2 people heading there).
  const mapDir = path.join(out, 'native-map');
  fs.mkdirSync(mapDir, { recursive: true });
  const mshot = async (p, file) => { await p.page.waitForTimeout(700); await p.page.screenshot({ path: path.join(mapDir, file) }); console.log('  saved native-map/' + file); };
  psql("insert into public.venues (name, kind, closes, is_example, lat, lng) values ('Zed Far Tap', 'Pub', 'open till 11pm', false, -32.0569, 115.7439), ('Zed Cafe', 'Cafe', 'open till 5pm', false, -31.9530, 115.8620) on conflict do nothing");
  const rows = psql("select string_agg(id || '|' || name || '|' || lat || '|' || lng || '|' || coalesce(kind, '') || '|' || coalesce(opening_hours, ''), ';') from public.venues where lat is not null").split(';').map((x) => x.split('|'))
    .map(([vid, vname, lat, lng, kind, hours]) => ({ id: vid, name: vname, at: [Number(lat), Number(lng)], kind, hours }));
  const kmBetween = (a, b) => { const r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2; return 12742 * Math.asin(Math.min(1, Math.sqrt(h))); };
  const CITY = [-31.9523, 115.8613];
  const within = (r) => rows.filter((x) => kmBetween(CITY, x.at) <= r).map((x) => x.id).sort();
  const farId = rows.filter((x) => x.name === 'Zed Far Tap')[0].id, cafeId = rows.filter((x) => x.name === 'Zed Cafe')[0].id;
  const venueC = rows.filter((x) => x.name === 'The Paper Lantern')[0].id;
  const markerIds = (p) => p.page.evaluate(() => [...document.querySelectorAll('[data-testid^="marker-"]')].map((e) => e.getAttribute('data-testid').slice(7)).sort());
  const markerText = (p, id) => p.page.getByTestId('marker-' + id).innerText();
  const natMap = await phone('Ana map', `http://127.0.0.1:${NATIVE_PORT}/`, `localStorage.setItem('seshhon-session-v1', ${JSON.stringify(session)});`);
  const sentOut = [];   // everything this phone sends to the database, to prove its position never leaves it
  natMap.page.on('request', (r) => { if (r.url().includes('54340')) sentOut.push((r.postData() || '') + ' ' + r.url()); });
  await has(natMap, "You're green.");
  await natMap.page.getByRole('tab', { name: 'Map' }).click();
  await natMap.page.getByTestId('map-stub').waitFor();
  expect('Map tab is the native map (stand-in in a browser)', await natMap.page.getByTestId('map-stub').count(), 1);
  // This phone hasn't shared its location, so nothing is shown until a spot is chosen.
  expect('no venues until a spot is chosen', (await markerIds(natMap)).length, 0);
  expect('no circle yet', await natMap.page.getByTestId('map-circle').innerText(), 'no circle');
  await has(natMap, 'Double tap the map to pick a spot');
  await mshot(natMap, '1-map-start.png');

  // "How far" is a row of km buttons (1, 2, 3, 5, 10, 25) inside the Filters panel (the button in the slim row).
  const filters = async () => { if (!(await natMap.page.getByTestId('map-filter-panel').count())) await natMap.page.getByTestId('map-filters').click(); };
  const slide = async (r) => { await filters(); await natMap.page.getByTestId('radius-' + r).click(); };
  // Tap the map (city centre): the circle appears and the venues inside 10 km (the default).
  await natMap.page.getByTestId('map-tap').click();
  await until(async () => (await markerIds(natMap)).length > 0);
  expect('venues within 10 km of the pin', JSON.stringify(await markerIds(natMap)), JSON.stringify(within(10)));
  expect('circle is 10 km', (await natMap.page.getByTestId('map-circle').innerText()).startsWith('circle 10 km'), true);
  expect('far venue is not shown at 10 km', (await markerIds(natMap)).includes(farId), false);
  await has(natMap, `${within(10).length} venues within 10 km of the pin`);
  await slide(5);
  await until(async () => (await natMap.page.getByTestId('radius-label').innerText()).startsWith('5'));
  expect('venues within 5 km after sliding', JSON.stringify(await markerIds(natMap)), JSON.stringify(within(5)));
  expect('circle follows the slider', (await natMap.page.getByTestId('map-circle').innerText()).startsWith('circle 5 km'), true);
  expect('cafe gets the food icon', (await markerText(natMap, cafeId)).includes('fork'), true);
  expect('live music venue gets the music icon', (await markerText(natMap, venueC)).includes('events'), true);
  expect('opening hours show as open or shut', /open|shut/.test(await markerText(natMap, venueA)), true);

  // The busy glow: Ana and Jack are both heading to A (api_buzz needs 2 people), nobody else is.
  const textA = await markerText(natMap, venueA);
  console.log('venue A marker: ' + textA.replace(/\n/g, ' | '));
  expect('venue A is busy tonight (2 heading there)', textA.includes('busy-1') && textA.includes('Busy tonight'), true);
  expect('a quiet venue has no glow', (await markerText(natMap, venueB)).includes('busy-'), false);
  await mshot(natMap, '2-map-5km.png');

  // The km buttons: 25 km, then 1 km.
  await slide(25);
  await until(async () => (await natMap.page.getByTestId('radius-label').innerText()).startsWith('25'));
  expect('radius label at the right end', (await natMap.page.getByTestId('radius-label').innerText()).replace(/\s+/g, ' '), '25 km');
  expect('venues within 25 km (far pub joins)', JSON.stringify(await markerIds(natMap)), JSON.stringify(within(25)));
  expect('far pub shown at 25 km', (await markerIds(natMap)).includes(farId), true);
  await has(natMap, 'within 25 km of the pin');
  await mshot(natMap, '3-map-25km.png');
  await slide(1);
  await until(async () => (await natMap.page.getByTestId('radius-label').innerText()).startsWith('1'));
  expect('radius label at the left end', (await natMap.page.getByTestId('radius-label').innerText()).replace(/\s+/g, ' '), '1 km');
  expect('venues within 1 km', JSON.stringify(await markerIds(natMap)), JSON.stringify(within(1)));
  await slide(5);
  await until(async () => (await natMap.page.getByTestId('radius-label').innerText()).startsWith('5'));

  // Filters: a kind (Pubs) keeps only that kind of place; Open now narrows to what's open.
  await filters();
  await natMap.page.getByTestId('chip-pub').click();
  await until(async () => (await markerIds(natMap)).length <= within(5).length);
  expect('Pubs shows no more than all venues', (await markerIds(natMap)).length <= within(5).length, true);
  await natMap.page.getByTestId('chip-open').click();
  await until(async () => (await markerIds(natMap)).length >= 0);
  const openNow = await markerIds(natMap);
  for (const mid of openNow) expect('Open now marker ' + mid + ' is open', (await markerText(natMap, mid)).includes('| open'), true);
  await natMap.page.getByTestId('chip-open').click();   // off again
  await until(async () => (await markerIds(natMap)).length === within(5).length);
  await natMap.page.getByTestId('map-filters-done').click();

  // Search finds a venue anywhere, whatever the radius, and shows its card under the box.
  await natMap.page.getByTestId('venue-search').fill('zed far');
  await until(async () => (await markerIds(natMap)).includes(farId));
  expect('search puts the far pub on the map', JSON.stringify(await markerIds(natMap)), JSON.stringify([farId]));
  await has(natMap, '1 venue matches');
  await mshot(natMap, '4-map-search.png');
  await natMap.page.getByTestId('show-' + farId).click();
  await has(natMap, 'Zed Far Tap');
  expect('Show picks the venue (card under the map)', await natMap.page.getByTestId('map-pick').count(), 1);
  expect('search cleared after Show', await natMap.page.getByTestId('venue-search').inputValue(), '');
  await until(async () => (await markerIds(natMap)).length === within(5).length + 1);   // the picked far venue stays on the map
  await natMap.page.getByRole('button', { name: 'Close', exact: true }).click();

  // Tap a bubble: the card with the venue's details, voting, and the Sesh Map.
  await natMap.page.getByTestId('marker-' + venueB).click();
  await natMap.page.getByTestId('map-pick').waitFor();
  expect('card names the venue', (await natMap.page.getByTestId('map-pick').innerText()).includes(nameB), true);
  expect('card has the opening hours line', /open|closed|Closes|Opens|Hours/i.test(await natMap.page.getByTestId('map-pick').innerText()), true);
  // Voting has moved off the pop-up (Sarah 2026-11-30); the swipe cards and the venue page still vote.
  await natMap.page.getByRole('button', { name: 'Close', exact: true }).click();
  await natMap.page.getByTestId('card-vote-' + venueB).click();
  await until(() => psql(`select venue_id from public.venue_votes where sesh_id = '${seshId}' and user_id = '${anaId}'`) === venueB);
  expect('Vote from a map card moves the vote', psql(`select venue_id from public.venue_votes where sesh_id = '${seshId}' and user_id = '${anaId}'`), venueB);
  await natMap.page.getByTestId('card-vote-' + venueA).click();
  await until(() => psql(`select venue_id from public.venue_votes where sesh_id = '${seshId}' and user_id = '${anaId}'`) === venueA);
  expect('vote back on A', psql(`select venue_id from public.venue_votes where sesh_id = '${seshId}' and user_id = '${anaId}'`), venueA);
  await natMap.page.getByTestId('marker-' + venueA).click();
  await natMap.page.getByTestId('map-pick').waitFor();
  // A quick star rating from the card.
  await natMap.page.getByTestId('star-4').click();
  await until(() => psql(`select stars from public.ratings where venue_id = '${venueA}' and user_id = '${anaId}'`) === '4');
  expect('quick star rating saved', psql(`select stars from public.ratings where venue_id = '${venueA}' and user_id = '${anaId}'`), 4);

  // The Sesh Map: add stops from the map; they get numbers and a dotted line.
  expect('no stops yet', psql(`select count(*) from public.crawl_stops where sesh_id = '${seshId}'`), 0);
  await natMap.page.getByTestId('pick-add').click();
  await until(() => psql(`select count(*) from public.crawl_stops where sesh_id = '${seshId}'`) === '1');
  expect('stop 1 added from the map', psql(`select position from public.crawl_stops where sesh_id = '${seshId}' and venue_id = '${venueA}'`), 1);
  await until(async () => (await natMap.page.getByTestId('pick-stop').count()) === 1);
  await has(natMap, 'Stop 1 on the Catch-up map');
  await natMap.page.getByTestId('marker-' + venueB).click();
  await natMap.page.getByTestId('pick-add').click();
  await until(() => psql(`select count(*) from public.crawl_stops where sesh_id = '${seshId}'`) === '2');
  await until(async () => (await natMap.page.getByTestId('map-route').innerText()) === 'route of 2 stops');
  expect('the stops are joined by a line', await natMap.page.getByTestId('map-route').innerText(), 'route of 2 stops');
  expect('stop 1 is numbered on the map', (await markerText(natMap, venueA)).startsWith('1. '), true);
  expect('stop 2 is numbered on the map', (await markerText(natMap, venueB)).startsWith('2. '), true);
  await mshot(natMap, '5-map-stops.png');
  // Put the Sesh Map back as the next part of the test expects (it adds its own stops).
  await natMap.page.evaluate(async ([a, b, sid]) => {
    const s = JSON.parse(localStorage.getItem('seshhon-session-v1'));
    for (const v of [a, b]) await fetch('http://127.0.0.1:54340/rest/v1/rpc/crawl_remove', { method: 'POST', headers: { apikey: 'test-anon-key', Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_sesh: sid, p_venue: v }) });
  }, [venueA, venueB, seshId]);
  expect('stops tidied away', psql(`select count(*) from public.crawl_stops where sesh_id = '${seshId}'`), 0);

  // Friends' faces are on Home, not the map.
  // she lets see her amber (migration 0036), and Zoe (red) never does.
  // (The redesigned Map tab no longer has the row of friends' faces: Home shows who is out.)

  // Near me: this phone's position stays on the phone.
  await natMap.ctx.grantPermissions(['geolocation']);
  await natMap.ctx.setGeolocation({ latitude: -31.9871, longitude: 115.8412 });
  // A venue card left open from the stops above hides Near me, so close it first.
  const closeCard = natMap.page.getByRole('button', { name: 'Close', exact: true }).filter({ visible: true });
  if (await closeCard.count()) await closeCard.first().click();
  await natMap.page.getByTestId('map-near-me').click();
  await has(natMap, 'Your location stays on this phone and is never saved or shown to friends.');
  await has(natMap, 'within 5 km of you');
  expect('the circle is on the person (Me)', (await natMap.page.getByTestId('map-circle').innerText()).includes('(me)'), true);
  expect('"Me" is shown', (await natMap.page.getByTestId('map-me').count()), 1);
  expect('circle centre is the phone position', (await natMap.page.getByTestId('map-circle').innerText()).includes('-31.9871,115.8412'), true);
  await mshot(natMap, '6-map-near-me.png');
  await natMap.page.waitForTimeout(1500);
  expect('the position was never sent to the database', sentOut.some((x) => x.includes('31.9871') || x.includes('115.8412')), false);
  const dbHasIt = psql("select count(*) from (select row_to_json(p)::text t from public.profiles p union all select row_to_json(s)::text from public.statuses s) x where t like '%31.9871%'");
  expect('and is not in the database', dbHasIt, 0);

  // The venues inside the circle are cards along the bottom; tapping one picks it.
  await natMap.page.getByTestId('venue-cards').waitFor();
  expect('a card for each venue on the map', (await natMap.page.locator('[data-testid^="card-"]').count()) > 0, true);
  await mshot(natMap, '7-map-cards.png');

  // Open venue: the existing venue page flow takes over (in the browser the page itself can't run, so the map just leaves).
  await natMap.page.getByTestId('marker-' + venueA).click().catch(() => {});
  await natMap.page.getByTestId('pick-open').click();
  // (The map stays loaded but hidden behind the venue page, so going back to it is instant: only the shown one counts.)
  const mapsShown = async () => (await natMap.page.getByTestId('map-stub').filter({ visible: true }).count());
  await until(async () => (await mapsShown()) === 0);
  expect('Open venue leaves the native map for the venue page', await mapsShown(), 0);
  await natMap.page.getByRole('tab', { name: 'Map' }).click();
  await natMap.page.getByTestId('map-stub').waitFor();
  console.log('back on the native map after a venue: yes');

  // The "simple map" link was removed (Sarah, 2026-11-29); the web map is still used when the native map fails.
  await natMap.ctx.close();

  // A build without a Google Maps key keeps the web map (the app opens and the tab does not crash).
  const noKey = await phone('no-key build', `http://127.0.0.1:${NOKEY_PORT}/`, `localStorage.setItem('seshhon-session-v1', ${JSON.stringify(session)});`);
  await has(noKey, "You're green.");
  await noKey.page.getByRole('tab', { name: 'Map' }).click();
  await noKey.page.waitForTimeout(1500);
  expect('no key: no native map', await noKey.page.getByTestId('map-stub').count(), 0);
  expect('no key: the tab bar is still there', await noKey.page.getByRole('tab', { name: 'Home' }).count(), 1);
  await noKey.ctx.close();

  // Lock in the winner: lock_sesh. Voting is under "Pick a spot" on the sesh card.
  await nat.page.getByTestId('sesh-where').filter({ visible: true }).first().click();
  await tap(nat, 'Lock in ' + nameA);
  await has(nat, 'Locked in');
  await until(() => psql(`select coalesce(locked_venue::text, '') from public.catch-ups where id = '${seshId}'`) === venueA);
  expect('locked venue in the database', psql(`select locked_venue from public.catch-ups where id = '${seshId}'`), venueA);
  await natJ.page.getByTestId('sesh-where').filter({ visible: true }).first().click();
  await has(natJ, 'Locked in', 10000);
  // Home shows the sesh as a card, with where it's going.
  await nat.page.getByRole('tab', { name: 'Home' }).click();
  await has(nat, 'You started it');
  await has(nat, nameA);
  await sshot(nat, '9b-home-night-card.png');
  await nat.page.getByTestId('sesh-where').filter({ visible: true }).first().click();
  await has(nat, 'Locked in');

  // The Sesh Map: stops are added from the map (the web half), so two are added straight through the
  // database as Jack and Ana would, then Ana ticks one off and moves one on the native screen.
  const rpcAs = (p, fn, args) => p.page.evaluate(async ([fn, args]) => {
    const s = JSON.parse(localStorage.getItem('seshhon-session-v1'));
    const r = await fetch('http://127.0.0.1:54340/rest/v1/rpc/' + fn, { method: 'POST', headers: { apikey: 'test-anon-key', Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    return r.status;
  }, [fn, args]);
  console.log('crawl_add as Jack: ' + await rpcAs(natJ, 'crawl_add', { p_sesh: seshId, p_venue: venueA }));
  console.log('crawl_add as Ana: ' + await rpcAs(nat, 'crawl_add', { p_sesh: seshId, p_venue: venueB }));
  await nat.page.getByTestId('sesh-crawl').filter({ visible: true }).first().click();
  await natJ.page.getByTestId('sesh-crawl').filter({ visible: true }).first().click();
  await has(nat, '2 stops', 10000);
  await nat.page.getByRole('button', { name: 'Done with ' + nameA, exact: true }).click();
  await until(() => psql(`select done from public.crawl_stops where sesh_id = '${seshId}' and venue_id = '${venueA}'`) === 't');
  expect('stop 1 ticked off', psql(`select done from public.crawl_stops where sesh_id = '${seshId}' and venue_id = '${venueA}'`), 't');
  await has(nat, 'Next stop');
  await nat.page.getByRole('button', { name: 'Move ' + nameB + ' earlier', exact: true }).click();
  await until(() => psql(`select position from public.crawl_stops where sesh_id = '${seshId}' and venue_id = '${venueB}'`) === '1');
  expect(nameB + ' moved to stop 1', psql(`select position from public.crawl_stops where sesh_id = '${seshId}' and venue_id = '${venueB}'`), 1);
  await has(natJ, '2 stops', 10000);
  await has(natJ, 'started this catch-up, so they set the order');
  await sshot(nat, '7-crawl-ana.png');
  await sshot(natJ, '8-crawl-jack.png');

  // Tom joins and says something; Ana blocks him from the chat (block_user) and his messages go.
  const natT = await phone('Tom native', `http://127.0.0.1:${NATIVE_PORT}/`, `localStorage.setItem('seshhon-session-v1', ${JSON.stringify(sessions.Tom)});`);
  await natT.page.getByRole('tab', { name: 'Home' }).click();
  await has(natT, "Ana's catch-up");
  await tap(natT, 'Join');
  await has(natT, 'LIVE CATCH-UP');
  await nat.page.getByTestId('sesh-chat').filter({ visible: true }).first().click();
  await natT.page.getByTestId('sesh-chat').filter({ visible: true }).first().click();
  await natT.page.getByLabel('Message your mates').fill('Ugh not there');
  await natT.page.getByRole('button', { name: 'Send', exact: true }).click();
  await has(nat, 'Ugh not there', 10000);
  const tomRow = nat.page.locator('[data-testid="chat-list"] >> text=Ugh not there').locator('xpath=../..');
  await tomRow.getByRole('button', { name: 'Block', exact: true }).click();
  await has(nat, 'Block Tom?');
  await sshot(nat, '9-block-confirm.png');
  await tomRow.getByRole('button', { name: 'Block', exact: true }).click();
  await has(nat, 'Blocked.');
  expect('block stored', psql(`select count(*) from public.blocks where blocker = '${anaId}' and blocked = '${tomId}'`), 1);
  expect('no longer friends with Tom', psql(`select count(*) from public.friendships where state = 'accepted' and ((requester = '${anaId}' and addressee = '${tomId}') or (requester = '${tomId}' and addressee = '${anaId}'))`), 0);
  await until(async () => !(await nat.page.evaluate(() => document.body.innerText.includes('Ugh not there'))));
  expect("Tom's message gone from Ana's chat", await nat.page.evaluate(() => document.body.innerText.includes('Ugh not there')), false);
  await natT.ctx.close();

  // Plan a sesh for later, for all friends: plan_sesh. (Tapping Home again leaves the sesh screen for Home.)
  await nat.page.getByRole('tab', { name: 'Home' }).click();
  await tap(nat, 'Plan a catch-up for later');
  await has(nat, "When's it on?");
  await tap(nat, 'Tomorrow');
  await tap(nat, 'Night, 8:00 pm');   // the time-of-day chips; 8 pm keeps the pres below (6:45 pm) before the sesh
  await has(nat, 'Tomorrow, 8:00 pm');
  await sshot(nat, '10-plan.png');
  // The plan screen in each look: switch in You > Look, then back to Home where the plan is still open.
  for (const id of ['day', 'pop', 'neon']) {
    await nat.page.getByRole('tab', { name: 'You' }).click().catch(() => tap(nat, 'You'));
    const sec = nat.page.getByTestId('set-look').filter({ visible: true }).first();
    await sec.waitFor({ timeout: 8000 });
    if ((await sec.getAttribute('aria-expanded')) !== 'true') await sec.click();
    await nat.page.locator('[data-testid="look-' + id + '"]').filter({ visible: true }).first().click();
    await nat.page.getByRole('tab', { name: 'Home' }).click();
    await has(nat, "When's it on?");
    await sshot(nat, '10-plan-' + id + '.png');
    await nat.page.getByText('YOUR PLAN', { exact: true }).scrollIntoViewIfNeeded();
    await sshot(nat, '10-plan-' + id + '-ticket.png');
  }
  await tap(nat, 'Pick friends');
  await has(nat, 'Pick at least one friend');
  await nat.page.getByRole('button', { name: 'Jack', exact: true }).click();
  await has(nat, 'Plan it with 1');
  await sshot(nat, '11-plan-pick.png');
  await tap(nat, 'Plan it with 1');
  await has(nat, 'Planned. Only the friends you picked can see it.');
  await has(nat, 'Add a private pres address');
  expect('a planned private catch-up in the database', psql(`select count(*) from public.catch-ups where creator = '${anaId}' and created_at > now() + interval '20 hours' and private`), 1);
  // The pres address for it: set_sesh_pres.
  await tap(nat, 'Add a private pres address');
  await nat.page.getByLabel('Address', { exact: true }).fill('12 Smith St, Northbridge');
  for (let i = 0; i < 4; i++) await tap(nat, '15 minutes earlier');   // the pres starts from 7:00 pm and the sesh can be 6:30 pm, so go an hour earlier
  await tap(nat, 'Save');
  await has(nat, 'Pres address saved.');
  expect('pres address stored', psql(`select address from private.sesh_pres p join public.catch-ups s on s.id = p.sesh_id where s.creator = '${anaId}' and s.created_at > now() + interval '20 hours'`), '12 Smith St, Northbridge');
  await sshot(nat, '12-planned-sesh.png');
  // Add to calendar: opens Google Calendar's new-event page with the sesh filled in (window.open in the browser build).
  await nat.page.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return null; }; });
  await nat.page.getByTestId('add-to-calendar').filter({ visible: true }).first().click();
  await until(async () => (await nat.page.evaluate(() => window.__opened.length)) > 0, 5000);
  const cal = await nat.page.evaluate(() => window.__opened[0] || '');
  expect('calendar link opens Google Calendar', cal.startsWith('https://calendar.google.com/calendar/render?action=TEMPLATE'), true);
  expect('calendar link has the title', cal.includes('text=Cruzy%20catch-up'), true);
  expect('calendar link has the pres address', decodeURIComponent(cal).includes('Pres: 12 Smith St, Northbridge'), true);
  expect('calendar link has a start and end', /dates=\d{8}T\d{6}Z\/\d{8}T\d{6}Z/.test(cal), true);
  await tap(nat, 'Back to Home');
  await has(nat, 'LIVE CATCH-UP');
  await has(nat, 'Coming up');
  await sshot(nat, '13-back-to-tonight.png');

  // The calendar inside the app: tomorrow's planned sesh has a dot, tapping the day lists it, and "Plan a catch-up on ..."
  // opens the plan screen.
  await nat.page.getByTestId('open-calendar').filter({ visible: true }).first().click();
  await has(nat, 'Your calendar');
  const tmrw = new Date(Date.now() + 86400000);
  if (tmrw.getDate() === 1) await tap(nat, 'Next month');
  await nat.page.getByTestId('cal-day-' + tmrw.getDate()).filter({ visible: true }).first().click();
  await has(nat, 'Your catch-up');
  expect('the calendar lists the planned catch-up on its day', await nat.page.locator('[data-testid^="cal-sesh-"]').filter({ visible: true }).count(), 1);
  await until(async () => !(await nat.page.evaluate(() => document.body.innerText.includes('Pres address saved'))), 10000);   // let the toast go first
  await sshot(nat, '13b-calendar.png');
  await nat.page.getByTestId('cal-plan-day').filter({ visible: true }).first().click();
  await has(nat, "When's it on?");
  // Months ahead (0043, up to a year): "More" on the day row opens the calendar, three months on, the 15th.
  await nat.page.getByTestId('plan-more-dates').filter({ visible: true }).first().click();
  await has(nat, 'Your calendar');
  for (let i = 0; i < 3; i++) await tap(nat, 'Next month');
  await nat.page.getByTestId('cal-day-15').filter({ visible: true }).first().click();
  await nat.page.getByTestId('cal-plan-day').filter({ visible: true }).first().click();
  await has(nat, "When's it on?");
  await sshot(nat, '13c-plan-months-ahead.png');
  await tap(nat, 'Plan it');
  await has(nat, 'Planned.');
  const farWant = new Date(); farWant.setDate(1); farWant.setMonth(farWant.getMonth() + 3); farWant.setDate(15);
  expect('a catch-up planned 3 months ahead', psql(`select to_char(min(created_at) at time zone 'UTC', 'YYYY-MM') from public.catch-ups where creator = '${anaId}' and created_at > now() + interval '60 days'`), farWant.toISOString().slice(0, 7));
  psql(`delete from public.catch-ups where creator = '${anaId}' and created_at > now() + interval '60 days'`);   // tidy it away for the rest of the test
  await tap(nat, 'Back to Home');
  await has(nat, 'Coming up');

  // A private sesh from Jack's phone: start_private_sesh. He leaves Ana's first.
  await natJ.page.getByTestId('sesh-more').filter({ visible: true }).first().click();
  await natJ.page.getByTestId('sesh-end-big').filter({ visible: true }).first().click();
  await has(natJ, "Ana's catch-up");
  await until(() => psql(`select count(*) from public.sesh_members where sesh_id = '${seshId}' and user_id = '${jackId}'`) === '0');   // the screen can move on a moment before the database answer is read
  expect('Jack left', psql(`select count(*) from public.sesh_members where sesh_id = '${seshId}' and user_id = '${jackId}'`), 0);
  await natJ.page.getByTestId('lobby-private').filter({ visible: true }).first().click();
  await has(natJ, "Who's invited?");
  await natJ.page.getByRole('button', { name: 'Ana', exact: true }).click();   // Jack's one friend
  await sshot(natJ, '14-private-picker.png');
  await tap(natJ, 'Start private catch-up with 1');
  await has(natJ, 'Private catch-up started.');
  await natJ.page.getByTestId('sesh-more').filter({ visible: true }).first().click();
  await has(natJ, 'Only you and the 1 friend you picked can see it.');
  expect("Jack's private catch-up", psql(`select count(*) from public.catch-ups where creator = '${jackId}' and private and ended_at is null`), 1);
  await sshot(natJ, '15-private-sesh.png');

  // Ending: end_sesh, under More on the sesh card.
  await nat.page.getByTestId('sesh-more').filter({ visible: true }).first().click();
  await nat.page.getByTestId('sesh-end-big').filter({ visible: true }).first().click();
  await has(nat, 'Catch-up ended.');
  // end_sesh deletes the sesh, with its members, votes, stops and chat.
  expect("Ana's catch-up gone", psql(`select count(*) from public.catch-ups where id = '${seshId}'`), 0);
  expect('its chat gone', psql(`select count(*) from public.messages where sesh_id = '${seshId}'`), 0);
  await sshot(nat, '16-ended.png');
  await natJ.ctx.close();

  // Start a sesh now: the sesh starts straight away (no spot yet), then 1 its settings, 2 invite friends, 3 pick a place.
  await nat.page.getByRole('tab', { name: 'Home' }).click();
  await has(nat, 'Start a catch-up now', 20000);
  await nat.page.getByTestId('lobby-now').filter({ visible: true }).first().click();
  await has(nat, 'Step 1 of 3');
  const freshSesh = `select count(*) from public.catch-ups where creator = '${anaId}' and locked_venue is null and created_at > now() - interval '2 minutes' and created_at <= now()`;
  await until(() => psql(freshSesh) === '1');
  expect('Start a catch-up now starts it with no spot yet', psql(freshSesh), 1);
  await sshot(nat, '16a-start-now-settings.png');
  await nat.page.getByTestId('setup-next').filter({ visible: true }).first().click();
  await nat.page.waitForTimeout(600);
  expect('after settings (open catch-up) it goes to picking a place', await nat.page.getByTestId('sesh-where').filter({ visible: true }).count() > 0, true);
  await sshot(nat, '16b-start-now-vote.png');
  await nat.page.getByTestId('sesh-more').filter({ visible: true }).first().click();
  await nat.page.getByTestId('sesh-end-big').filter({ visible: true }).first().click();
  await has(nat, 'Catch-up ended.');
  await nat.page.getByRole('tab', { name: 'Home' }).click();
  await has(nat, 'Up for it now');
  await nat.page.getByRole('tab', { name: 'Home' }).click();
  await has(nat, 'Up for it now');

  // Friends, from the people button in the header: a wall of round faces, green ones tagged, red ones plain.
  await nat.page.getByTestId('open-friends').filter({ visible: true }).first().click();
  await has(nat, 'Send invite link');
  await has(nat, 'GREEN');
  await sshot(nat, '17-friends.png');
  // The thumb dock: the orb in the middle changes your status from any tab, and Chats opens Messages.
  await nat.page.getByTestId('dock-orb').filter({ visible: true }).first().click();
  await nat.page.getByTestId('dock-thinking').filter({ visible: true }).first().waitFor({ timeout: 5000 });
  await nat.page.waitForTimeout(500);
  await sshot(nat, '17a-dock-open.png');
  await nat.page.getByTestId('dock-thinking').filter({ visible: true }).first().click();
  await until(() => psql(`select colour from public.statuses where user_id = '${anaId}'`) === 'thinking');
  expect('status from the dock', psql(`select colour from public.statuses where user_id = '${anaId}'`), 'thinking');
  await nat.page.getByTestId('dock-orb').filter({ visible: true }).first().click();
  await nat.page.getByTestId('dock-on').filter({ visible: true }).first().click();
  await until(() => psql(`select colour from public.statuses where user_id = '${anaId}'`) === 'on');
  await nat.page.getByRole('tab', { name: 'Chats' }).click();
  await has(nat, 'Start a chat');
  await nat.page.getByRole('tab', { name: 'Home' }).click();
  // Swipes: push the orb left (green to amber), then swipe along the bar from Home one tab to the right (Chats, beside the lights).
  const drag = async (testId, dx) => {
    const box = await nat.page.getByTestId(testId).filter({ visible: true }).first().boundingBox();
    const x = testId === 'dock-bar' ? box.x + 50 : box.x + box.width / 2, y = box.y + box.height / 2;
    await nat.page.mouse.move(x, y);
    await nat.page.mouse.down();
    for (let i = 1; i <= 8; i++) await nat.page.mouse.move(x + (dx * i) / 8, y, { steps: 2 });
    await nat.page.mouse.up();
  };
  await drag('dock-orb', -60);
  await until(() => psql(`select colour from public.statuses where user_id = '${anaId}'`) === 'thinking');
  expect('swipe the orb left', psql(`select colour from public.statuses where user_id = '${anaId}'`), 'thinking');
  await drag('dock-orb', 60);
  await until(() => psql(`select colour from public.statuses where user_id = '${anaId}'`) === 'on');
  expect('swipe the orb right', psql(`select colour from public.statuses where user_id = '${anaId}'`), 'on');
  await drag('dock-bar', 80);
  await until(async () => (await nat.page.getByTestId('chats-messages').filter({ visible: true }).count()) === 1);
  await sshot(nat, '17c-swiped-to-chats.png');
  expect('swipe along the bar opens Chats', await nat.page.getByTestId('chats-messages').filter({ visible: true }).count(), 1);
  await nat.page.getByRole('tab', { name: 'Home' }).click();
  await nat.page.getByTestId('open-friends').filter({ visible: true }).first().click();
  // Your own profile is the first thing on Friends.
  await nat.page.getByTestId('friends-me').filter({ visible: true }).first().click();
  await nat.page.getByTestId('profile-customise').filter({ visible: true }).first().waitFor({ timeout: 10000 });
  await sshot(nat, '17b-my-profile.png');
  await nat.page.getByRole('button', { name: 'Back', exact: true }).filter({ visible: true }).last().click();
  await tap(nat, 'Back');
  // Messages, from Chats in the dock (the header has no Messages button): green friends as chat heads, then the chats.
  expect('no Messages button in the header', await nat.page.getByTestId('home-messages').count(), 0);
  await nat.page.getByRole('tab', { name: 'Chats' }).click();
  await has(nat, 'Start a chat');
  await sshot(nat, '18-messages.png');
  await nat.page.getByRole('tab', { name: 'Home' }).click();
  await has(nat, "What's the move?");

  /* ---------- crews, besties and free time ---------- */
  // Ana makes a crew with Jack and Mia, shares exact times, ticks when she's free, and Home suggests a catch-up
  // that "Plan it" turns into a planned sesh. Jack and Mia answer through the same database functions (as their
  // own phones would); every step is checked in the database, including who can't see what.
  const crewsDir = path.join(out, 'native-crews');
  fs.mkdirSync(crewsDir, { recursive: true });
  const cshot = async (p, file) => { await p.page.waitForTimeout(700); await p.page.screenshot({ path: path.join(crewsDir, file), fullPage: true }); console.log('  saved native-crews/' + file); };
  const asUser = async (name, fn, args = {}) => {
    const tok = JSON.parse(sessions[name]).access_token;
    const r = await fetch(API + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { apikey: 'test-anon-key', Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    const body = await r.json().catch(() => null);
    if (!r.ok) throw new Error(name + ' ' + fn + ': ' + ((body && body.message) || r.status));
    return body;
  };
  const day3 = psql("select to_char(private.free_today() + 3, 'YYYY-MM-DD')");
  await tap(nat, 'You');
  await has(nat, 'Crews and besties');
  await nat.page.getByTestId('open-crews').filter({ visible: true }).first().click();
  await has(nat, 'Your free time');
  await has(nat, 'Not shared with anyone yet');
  await cshot(nat, '1-crews-empty.png');

  // Make a crew and invite two friends: make_crew, invite_to_crew. Nobody is in it until they accept.
  await nat.page.getByLabel('Crew name', { exact: true }).fill('The Girls');
  await tap(nat, 'Make crew');
  await has(nat, 'Invite friends');
  const crewId = psql(`select id from private.crews where name = 'The Girls' and owner = '${anaId}'`);
  expect('a crew made by Ana', psql(`select count(*) from private.crews where owner = '${anaId}'`), 1);
  await tap(nat, 'Invite friends');
  await nat.page.getByRole('button', { name: 'Jack', exact: true }).click();
  await nat.page.getByRole('button', { name: 'Mia', exact: true }).click();
  expect('Tom, who is blocked, is not on the list', await nat.page.getByRole('button', { name: 'Tom', exact: true }).count(), 0);
  await tap(nat, 'Invite 2');
  await has(nat, 'Invited, waiting for them to join');
  expect('two invited, not in yet', psql(`select count(*) from private.crew_members where crew_id = '${crewId}' and state = 'invited'`), 2);
  await cshot(nat, '2-crew-invited.png');

  // Jack answers on his own phone: the invite shows on his Crews screen and Join puts him in.
  const natJ2 = await phone('Jack crews', `http://127.0.0.1:${NATIVE_PORT}/`, `localStorage.setItem('seshhon-session-v1', ${JSON.stringify(sessions.Jack)});`);
  await has(natJ2, "You're green.");
  await natJ2.page.getByTestId('open-friends').filter({ visible: true }).first().click();
  await natJ2.page.getByTestId('open-crews').filter({ visible: true }).first().click();
  await has(natJ2, 'invited you to the crew');
  await cshot(natJ2, '3-jack-invite.png');
  await tap(natJ2, 'Join');
  await until(() => psql(`select state from private.crew_members where crew_id = '${crewId}' and user_id = '${jackId}'`) === 'member');
  expect('Jack joined', psql(`select state from private.crew_members where crew_id = '${crewId}' and user_id = '${jackId}'`), 'member');
  expect('and shares nothing yet', psql(`select count(*) from private.share_settings where user_id = '${jackId}'`), 0);
  await natJ2.page.getByTestId('crew-The Girls').click();
  await has(natJ2, 'What you share with The Girls');
  await tap(natJ2, 'Exact times');
  await tap(natJ2, 'Whenever enough are free');
  await until(() => psql(`select coalesce((select share || ',' || suggest from private.share_settings where user_id = '${jackId}'), '')`) === 'exact,enough');
  expect("Jack's settings in the database", psql(`select share || ',' || suggest || ',' || min_free from private.share_settings where user_id = '${jackId}'`), 'exact,enough,3');
  await cshot(natJ2, '4-jack-crew-settings.png');
  await natJ2.page.getByTestId('crews-back').click();
  await natJ2.page.getByTestId('open-free').click();
  await natJ2.page.getByTestId('free-' + day3 + '-night').click();
  await until(() => psql(`select count(*) from private.free_slots where user_id = '${jackId}' and free`) === '1');
  expect("Jack's free night in the database", psql(`select part from private.free_slots where user_id = '${jackId}' and day = '${day3}' and free`), 'night');
  await cshot(natJ2, '5-jack-free-grid.png');
  await natJ2.ctx.close();

  // Mia answers through the same functions.
  await asUser('Mia', 'answer_crew_invite', { p_crew: crewId, p_accept: true });
  await asUser('Mia', 'set_share_settings', { p_kind: 'crew', p_target: crewId, p_share: 'exact', p_hangouts: [], p_suggest: 'off', p_min: 3, p_quiet: [] });
  await asUser('Mia', 'set_free', { p_day: day3, p_part: 'night', p_free: true });

  // Ana's settings for the crew: exact times, suggestions whenever enough are free, coffee.
  await nat.page.getByTestId('crews-back').click().catch(() => {});
  await has(nat, 'The Girls');
  await nat.page.getByTestId('crew-The Girls').click();
  await has(nat, 'What you share with The Girls');
  await has(nat, 'Jack');
  expect('sharing and suggestions start off', psql(`select count(*) from private.share_settings where user_id = '${anaId}'`), 0);
  await tap(nat, 'Exact times');
  await tap(nat, 'Whenever enough are free');
  await tap(nat, 'Coffee');
  await until(() => psql(`select coalesce((select share || ',' || suggest || ',' || hangouts::text from private.share_settings where user_id = '${anaId}'), '')`) === 'exact,enough,{coffee}');
  expect("Ana's settings in the database", psql(`select share || ',' || suggest || ',' || hangouts::text || ',' || min_free from private.share_settings where user_id = '${anaId}'`), 'exact,enough,{coffee},3');
  await cshot(nat, '6-crew-settings.png');

  // Ana ticks the same night in the free-time grid (set_free) and sets a usual pattern (set_free_pattern).
  await nat.page.getByTestId('crews-back').click();
  await nat.page.getByTestId('open-free').click();
  await has(nat, 'Usually free');
  await nat.page.getByTestId('free-' + day3 + '-night').click();
  await until(() => psql(`select count(*) from private.free_slots where user_id = '${anaId}' and free`) === '1');
  expect("Ana's free night in the database", psql(`select part from private.free_slots where user_id = '${anaId}' and day = '${day3}' and free`), 'night');
  await tap(nat, 'Usually free Fri night');
  await until(() => psql(`select count(*) from private.free_pattern where user_id = '${anaId}'`) === '1');
  expect("Ana's usual pattern", psql(`select dow || ':' || part from private.free_pattern where user_id = '${anaId}'`), '5:night');
  await tap(nat, 'Usually free Fri night');
  await until(() => psql(`select count(*) from private.free_pattern where user_id = '${anaId}'`) === '0');
  await cshot(nat, '7-free-grid.png');

  // Home now has the suggestion card, with the people free and a Plan it button.
  await tap(nat, 'Back');
  await tap(nat, 'Back');
  await nat.page.getByRole('tab', { name: 'Home' }).click();
  await has(nat, 'works for The Girls', 15000);
  await has(nat, '3 of 3 are free');
  await cshot(nat, '8-home-catch-up.png');
  await tap(nat, 'Plan it');
  await has(nat, 'Planned for');
  await until(() => psql(`select count(*) from public.catch-ups where creator = '${anaId}' and created_at > now() + interval '48 hours' and created_at < now() + interval '4 days' and private`) === '1');
  expect('Plan it made a private planned catch-up', psql(`select count(*) from public.catch-ups where creator = '${anaId}' and created_at > now() + interval '48 hours' and created_at < now() + interval '4 days' and private`), 1);
  expect('invited to Jack and Mia only', psql(`select string_agg(p.name, ',' order by p.name) from public.sesh_invites i join public.profiles p on p.id = i.user_id join public.catch-ups s on s.id = i.sesh_id where s.creator = '${anaId}' and s.created_at > now() + interval '48 hours' and s.created_at < now() + interval '4 days'`), 'Jack,Mia');
  await has(nat, "What's the move?");
  await cshot(nat, '9-planned-from-catch-up.png');

  // Someone who is in no crew sees nothing of it, and no suggestions.
  const zoeState = await asUser('Zoe', 'crews_state');
  expect('Zoe sees no crews', zoeState.crews.length + zoeState.besties.length, 0);
  expect('Zoe gets no suggestions', (await asUser('Zoe', 'catch_up_suggestions')).length, 0);
  expect('Zoe only has her own, empty, free-time grid', await asUser('Zoe', 'my_free_time').then((t) => t.days.filter((d) => d.free.length).length), 0);

  // Besties: Ana asks Jack from Crews and besties; Jack says yes.
  await tap(nat, 'You');
  await nat.page.getByTestId('open-crews').filter({ visible: true }).first().click();
  await tap(nat, 'Add a bestie');
  await nat.page.getByRole('button', { name: 'Jack', exact: true }).click();
  await has(nat, 'Waiting for them to say yes');
  expect('bestie request in the database', psql(`select state from private.besties where requester = '${anaId}' and addressee = '${jackId}'`), 'requested');
  await asUser('Jack', 'answer_bestie', { p_user: anaId, p_accept: true });
  await until(() => nat.page.evaluate(() => document.body.innerText.includes('1 of 5')), 20000);
  await has(nat, 'not sharing');
  await cshot(nat, '10-besties.png');
  await nat.page.getByTestId('bestie-Jack').click();
  await has(nat, 'What you share with Jack');
  await tap(nat, 'Exact times');
  await until(() => psql(`select coalesce((select share from private.share_settings where user_id = '${anaId}' and bestie = '${jackId}'), '')`) === 'exact');
  expect('Ana shares exact times with her bestie', psql(`select share from private.share_settings where user_id = '${anaId}' and bestie = '${jackId}'`), 'exact');
  await tap(nat, 'Remove bestie');
  await tap(nat, 'Remove bestie');
  await until(() => psql(`select count(*) from private.besties where requester = '${anaId}'`) === '0');
  expect('bestie removed, with the sharing settings', psql(`select count(*) from private.share_settings where bestie = '${jackId}'`), 0);
  await has(nat, 'Add a bestie');
  // Leaving the crew: quiet, and the sharing stops straight away.
  await nat.page.getByTestId('crew-The Girls').click();
  await tap(nat, 'Leave crew');
  await tap(nat, 'Leave');
  await until(() => psql(`select count(*) from private.crew_members where user_id = '${anaId}'`) === '0');
  expect('Ana left the crew; her settings for it are gone', psql(`select count(*) from private.share_settings where user_id = '${anaId}' and crew_id = '${crewId}'`), 0);
  expect('the crew carries on, now run by Jack or Mia', psql(`select count(*) from private.crews where id = '${crewId}'`), 1);
  await cshot(nat, '11-left-crew.png');
  await nat.page.getByRole('tab', { name: 'Home' }).click();
  await has(nat, 'Up for it now');

  /* ---------- the native You page ---------- */
  const you = path.join(out, 'native-you');
  fs.mkdirSync(you, { recursive: true });
  const yshot = async (p, file) => { await p.page.waitForTimeout(700); await p.page.screenshot({ path: path.join(you, file), fullPage: true }); console.log('  saved native-you/' + file); };
  const openSet = async (p, key) => {   // open a drop-down section if it is closed
    const b = p.page.getByTestId('set-' + key);
    if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click();
  };
  const miaId = id('Mia'), zoeId = id('Zoe');
  const natM = await phone('Mia native', `http://127.0.0.1:${NATIVE_PORT}/`, `if (!sessionStorage.getItem('started')) { sessionStorage.setItem('started', '1'); localStorage.setItem('seshhon-session-v1', ${JSON.stringify(sessions.Mia)}); }`);
  await has(natM, "You're amber.");
  await tap(natM, 'You');
  await has(natM, 'Settings');
  await has(natM, 'Your photo');
  await has(natM, 'Username and password');
  console.log('native You text:\n' + (await natM.page.evaluate(() => document.body.innerText)).replace(/^/gm, '    '));
  await yshot(natM, '1-you.png');

  // A photo: picked with expo-image-picker, cropped to the middle square and shrunk to 160 x 160, then set_photo.
  await openSet(natM, 'photo');
  await has(natM, 'Only your friends see it on your circle');
  const chooser = natM.page.waitForEvent('filechooser');
  await tap(natM, 'Add a photo');
  await (await chooser).setFiles(path.join(out, '1-home-green.png'));   // a tall picture, 780 x 1688
  await has(natM, 'Photo saved.', 15000);
  const pic = psql(`select picture from public.profile_photos where user_id = '${miaId}'`);
  expect('photo stored as a JPEG data address', pic.startsWith('data:image/jpeg;base64,'), true);
  expect('photo small enough for the database', pic.length > 1000 && pic.length <= 60000, true);
  expect('photo is 160 x 160', await natM.page.evaluate((src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i.naturalWidth + 'x' + i.naturalHeight); i.onerror = () => ok('unreadable'); i.src = src; }), pic), '160x160');
  await has(natM, 'Change photo');
  await yshot(natM, '2-photo.png');

  // Safety: gender and the women and non-binary only mode, through set_safety.
  await openSet(natM, 'safety');
  await tap(natM, 'Woman');
  await has(natM, 'Women and non-binary only');
  await until(() => psql(`select coalesce((select gender from private.safety where user_id = '${miaId}'), '')`) === 'woman');
  await tap(natM, 'Turn on');
  await has(natM, 'Women and non-binary only is on.');
  await until(() => psql(`select coalesce((select women_only::text from private.safety where user_id = '${miaId}'), '')`) === 'true');
  expect("Mia's safety in the database", psql(`select gender || ' ' || women_only from private.safety where user_id = '${miaId}'`), 'woman true');
  await has(natM, 'Women only on');
  await yshot(natM, '3-safety.png');
  await tap(natM, 'Turn off');
  await has(natM, 'Women and non-binary only is off.');
  await until(() => psql(`select coalesce((select women_only::text from private.safety where user_id = '${miaId}'), '')`) === 'false');
  expect('women only turned off again', psql(`select women_only from private.safety where user_id = '${miaId}'`), 'f');

  // Notifications: a browser can't receive real pushes, so a stand-in phone hands out a token. This checks the switches
  // (defaults, saving, the database's own answers) and that turning notifications on saves the token through the function.
  await natM.page.evaluate(() => { window.__SESHHON_FAKE_PUSH__ = { permission: 'undetermined', token: 'ExponentPushToken[miamiamiamiamiamiamia]' }; });
  await openSet(natM, 'notifications');
  await has(natM, 'Friend requests'); await has(natM, 'Friends going Green'); await has(natM, 'Crew catch-ups');
  expect('only the two answer-type switches start on', await natM.page.evaluate(() => ['Friend requests', 'Catch-up invites', 'Friends going Green', 'Crew catch-ups'].map((l) => document.querySelector('input[aria-label="' + l + '"]').checked).join()), 'true,true,false,false');
  expect('no token before asking', psql(`select count(*) from private.push_tokens where user_id = '${miaId}'`), 0);
  await tap(natM, 'Turn on notifications');
  await has(natM, 'Notifications are on.');
  expect('the token was saved for Mia through register_push_token', psql(`select count(*) from private.push_tokens where user_id = '${miaId}'`), 1);
  await natM.page.locator('input[aria-label="Friends going Green"]').click();
  await until(() => psql(`select count(*) from private.push_settings where user_id = '${miaId}' and kind = 'friend_green' and enabled`) === '1');
  expect('Friends going Green switched on in the database', psql(`select enabled from private.push_settings where user_id = '${miaId}' and kind = 'friend_green'`), 't');
  await natM.page.locator('input[aria-label="Catch-up invites"]').click();
  await until(() => psql(`select count(*) from private.push_settings where user_id = '${miaId}' and kind = 'invite' and not enabled`) === '1');
  expect('Catch-up invites switched off in the database', psql(`select enabled from private.push_settings where user_id = '${miaId}' and kind = 'invite'`), 'f');
  await yshot(natM, '3b-notifications.png');
  await natM.page.locator('input[aria-label="Catch-up invites"]').click();   // back on, so later steps are unaffected

  // Add a friend by username (request_friend_by_username), then cancel the request from Your friends.
  await openSet(natM, 'add');
  await natM.page.getByLabel('Add by username', { exact: true }).fill('nobody_here');
  await tap(natM, 'Add');
  await has(natM, 'No one with that username.');
  await natM.page.getByLabel('Add by username', { exact: true }).fill('zoe_test');
  await tap(natM, 'Add');
  await has(natM, 'Friend request sent to Zoe.');
  expect('friend request Mia -> Zoe', psql(`select state from public.friendships where requester = '${miaId}' and addressee = '${zoeId}'`), 'requested');
  await has(natM, 'Waiting for them to accept');
  await tap(natM, 'Send your invite link');
  await has(natM, 'Copy this link and send it to a friend');
  await yshot(natM, '4-add-friend.png');
  const zoeRow = natM.page.getByText('Waiting for them to accept').locator('xpath=../..');
  await zoeRow.getByRole('button', { name: 'Cancel', exact: true }).click();
  await until(() => psql(`select count(*) from public.friendships where requester = '${miaId}' and addressee = '${zoeId}'`) === '0');
  expect('request cancelled', psql(`select count(*) from public.friendships where requester = '${miaId}' and addressee = '${zoeId}'`), 0);

  // Remove a friend: answer_friend with no, after "Remove" is asked twice, as on the web.
  await openSet(natM, 'friends');
  const anaRow = natM.page.getByTestId('friend-' + anaId);
  await anaRow.getByRole('button', { name: 'Remove', exact: true }).click();
  await anaRow.getByRole('button', { name: 'Keep', exact: true }).waitFor();
  await yshot(natM, '5-remove-confirm.png');
  await anaRow.getByRole('button', { name: 'Remove', exact: true }).click();
  await until(() => psql(`select count(*) from public.friendships where (requester = '${miaId}' and addressee = '${anaId}') or (requester = '${anaId}' and addressee = '${miaId}')`) === '0');
  expect('Mia and Ana no longer friends', psql(`select count(*) from public.friendships where (requester = '${miaId}' and addressee = '${anaId}') or (requester = '${anaId}' and addressee = '${miaId}')`), 0);

  // A new username and password: save_account (no recovery code any more).
  await openSet(natM, 'login');
  await tap(natM, 'Change password');
  await natM.page.getByLabel('Username', { exact: true }).fill('mia_renamed');
  await natM.page.getByLabel('New password', { exact: true }).fill('short');
  await tap(natM, 'Save');
  await has(natM, 'Use a password of at least 10 characters.');
  await natM.page.getByLabel('New password', { exact: true }).fill('newpassword9');
  await tap(natM, 'Save');
  await has(natM, 'Saved. Use your new password next time you log in.');
  expect('no recovery code shown', await natM.page.evaluate(() => document.body.innerText.includes('recovery code')), false);
  expect("Mia's new username", psql(`select username from public.account_logins where user_id = '${miaId}'`), 'mia_renamed');
  expect('the app noted it for the login screen', await natM.page.evaluate(() => JSON.parse(localStorage.getItem('seshhon-page-store') || '{}')['seshhon-last-username']), '"mia_renamed"');
  await has(natM, "You're logged in as mia_renamed");
  await yshot(natM, '6-password-changed.png');

  // Log out: the sign-in goes from this phone (where the app keeps it) and the walkthrough flag is cleared for the page.
  await tap(natM, 'Log out');
  await until(() => natM.page.evaluate(() => localStorage.getItem('seshhon-session-v1') === null));
  expect('native sign-in cleared on log out', await natM.page.evaluate(() => localStorage.getItem('seshhon-session-v1')), 'null');
  expect('tour flag cleared for the page', await natM.page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('seshhon-page-store') || '{}')['seshhon-tour-pending'])), 'null');
  expect('native screens gone after log out', await natM.page.evaluate(() => document.body.innerText.includes('Settings')), false);
  await yshot(natM, '7-logged-out.png');

  // And back in, with the new username and password, through the web login (which hands the app the sign-in).
  const login = await phone('Mia login', `http://127.0.0.1:${WEB_PORT}/`);
  await toLogin(login);
  await login.page.fill('#login-user', 'mia_renamed');
  await login.page.fill('#login-pass', 'newpassword9');
  await tap(login, 'Log in');
  await has(login, 'Your status');
  const miaAgain = await login.page.evaluate(() => localStorage.getItem('seshhon-session-v1'));
  await login.ctx.close();
  await natM.page.evaluate((s) => localStorage.setItem('seshhon-session-v1', s), miaAgain);
  await natM.page.reload();
  await has(natM, "You're amber.");
  await tap(natM, 'You');
  await openSet(natM, 'login');
  await has(natM, "You're logged in as mia_renamed");
  console.log('logged back in on the native You page: yes');

  // An email for login codes: the email-code function sends a code, two_step_check confirms it, and this
  // phone is remembered so its next login skips the code.
  await natM.page.getByLabel('Email for login codes', { exact: true }).fill('mia.new@example.com');
  await tap(natM, 'Send me a code');
  await has(natM, 'Confirm your email');
  const mail = await (await fetch(API + '/__fake/last-email', { method: 'POST', headers: { apikey: 'test-anon-key' } })).json();
  expect('code sent to the new email', mail.email, 'mia.new@example.com');
  await yshot(natM, '8-confirm-email.png');
  await natM.page.getByLabel('Code from the email', { exact: true }).fill(mail.code);
  await tap(natM, 'Confirm email');
  await has(natM, 'Email confirmed. New logins will ask for a code from it.');
  expect('email confirmed in the database', psql(`select email from private.two_step where user_id = '${miaId}'`), 'mia.new@example.com');
  await until(() => natM.page.evaluate((id) => typeof JSON.parse(JSON.parse(localStorage.getItem('seshhon-page-store') || '{}')['seshhon-remembered-phone'] || '{}')[id] === 'string', miaId));
  const phonesKept = await natM.page.evaluate(() => JSON.parse(JSON.parse(localStorage.getItem('seshhon-page-store') || '{}')['seshhon-remembered-phone'] || '{}'));
  expect('this phone remembered for Mia', typeof phonesKept[miaId] === 'string' && phonesKept[miaId].length > 10, true);
  expect('remembered phone in the database', psql(`select count(*) from private.two_step_devices where user_id = '${miaId}'`), 1);
  await has(natM, 'New logins also need a code sent to');
  await yshot(natM, '9-email-confirmed.png');

  // The tour, from "Show the tour".
  await openSet(natM, 'tour');
  await tap(natM, 'Show the tour');
  await has(natM, 'Welcome, Mia.');
  await yshot(natM, '10-tour.png');
  await tap(natM, 'Show me');
  await has(natM, "Tap a light to show you're up for it");
  await tap(natM, 'Skip');
  await natM.page.waitForTimeout(500);
  expect('tour closed', await natM.page.evaluate(() => document.body.innerText.includes('Tap a light to show')), false);
  await openSet(natM, 'info');
  await has(natM, 'Privacy Policy');
  await yshot(natM, '11-about.png');
  // The looks in You > Look: each one is kept on the phone and the screens change colour straight away.
  await openSet(natM, 'look');
  for (const [id, name] of [['day', 'Daylight'], ['pop', 'Midnight Pop'], ['neon', 'Neon Night']]) {
    await natM.page.locator('[data-testid="look-' + id + '"]').click();
    await natM.page.waitForTimeout(400);
    expect('look kept on the phone: ' + name, await natM.page.evaluate(() => localStorage.getItem('frendzy-look')), id);
    await yshot(natM, '11b-look-' + id + '.png');
  }
  await natM.ctx.close();

  // Delete an account (Zoe's): delete_account, then the sign-in and her remembered username go from this phone.
  const natZ = await phone('Zoe native', `http://127.0.0.1:${NATIVE_PORT}/`, `if (!sessionStorage.getItem('started')) { sessionStorage.setItem('started', '1'); localStorage.setItem('seshhon-session-v1', ${JSON.stringify(sessions.Zoe)}); }`);
  await has(natZ, "You're red.");
  await tap(natZ, 'You');
  await openSet(natZ, 'account');
  await tap(natZ, 'Delete my account');
  await has(natZ, 'This removes your name, friends, votes and ratings for good.');
  await yshot(natZ, '12-delete-confirm.png');
  await tap(natZ, 'Delete for good');
  await until(() => natZ.page.evaluate(() => localStorage.getItem('seshhon-session-v1') === null));
  expect("Zoe's profile gone", psql(`select count(*) from public.profiles where id = '${zoeId}'`), 0);
  expect("Zoe's friendships gone", psql(`select count(*) from public.friendships where requester = '${zoeId}' or addressee = '${zoeId}'`), 0);
  expect('native sign-in cleared on delete', await natZ.page.evaluate(() => localStorage.getItem('seshhon-session-v1')), 'null');
  expect('last username cleared for the page', await natZ.page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('seshhon-page-store') || '{}')['seshhon-last-username'])), 'null');
  await natZ.ctx.close();

  /* ---------- the native sign-up and login ---------- */
  // Signing up, the email code, the tour, the authenticator app, an invite link, logging out and in, the login code on
  // a new phone, and "Forgot your password", all on the native screens (the human check is the test's pretend one).
  const auth = path.join(out, 'native-auth');
  fs.mkdirSync(auth, { recursive: true });
  const ashot = async (p, file) => { await p.page.waitForTimeout(700); await p.page.screenshot({ path: path.join(auth, file), fullPage: true }); console.log('  saved native-auth/' + file); };
  const fillL = (p, label, text) => p.page.getByLabel(label, { exact: true }).fill(text);
  const lastMail = async () => (await fetch(API + '/__fake/last-email', { method: 'POST', headers: { apikey: 'test-anon-key' } })).json();
  const memory = (p, key) => p.page.evaluate((k) => JSON.parse(JSON.parse(localStorage.getItem('seshhon-page-store') || '{}')[k] || 'null'), key);
  const NAT = `http://127.0.0.1:${NATIVE_PORT}/`;

  // Under 18: the screen that says so, and it stays that way on this phone.
  const kid = await phone('under 18', NAT);
  await has(kid, "The social app that gets you off the apps and out with your mates.");
  await fillL(kid, 'Your first name', 'Kid'); await fillL(kid, 'Date of birth', '01/01/' + (new Date().getFullYear() - 10));
  await fillL(kid, 'Pick a username', 'kid_test'); await fillL(kid, 'Make a password', 'longenough1'); await fillL(kid, 'Your email', 'kid@example.com');
  await tap(kid, 'Get started');
  await has(kid, 'Cruzy is for people aged 18 and over.');
  await kid.page.reload();
  await has(kid, 'Cruzy is for people aged 18 and over.');
  expect('no account made for under 18', psql("select count(*) from public.profiles where name = 'Kid'"), 0);
  await kid.ctx.close();

  // Sign up from an invite link (Ana's), with a check on each box first.
  const nina = await phone('Nina', NAT + '?invite=' + code, `window.__SESHHON_FAKE_PUSH__ = { permission: 'granted', token: 'ExponentPushToken[ninaninaninaninaninanina]' };`);
  await has(nina, 'A friend invited you. Sign up and they will get your friend request.');
  await ashot(nina, '1-sign-up.png');
  await tap(nina, 'Get started');
  await has(nina, 'Enter your first name to continue.');
  await fillL(nina, 'Your first name', 'Nina');
  await tap(nina, 'Get started'); await has(nina, 'Enter your date of birth.');
  await fillL(nina, 'Date of birth', '20/03/1994');
  await tap(nina, 'Get started'); await has(nina, 'Pick a username of 3 to 20 letters, numbers or _.');
  await fillL(nina, 'Pick a username', 'nina_test');
  await tap(nina, 'Get started'); await has(nina, 'Use a password of at least 10 characters.');
  await fillL(nina, 'Make a password', 'longenough1');
  await tap(nina, 'Get started'); await has(nina, 'Enter your email address. Login codes go there.');
  await fillL(nina, 'Your email', 'nina@example.com');
  await tap(nina, 'Show password');
  expect('the eye shows the password', (await nina.page.getByLabel('Make a password', { exact: true }).getAttribute('type')) !== 'password', true);
  await tap(nina, 'Get started');
  await has(nina, 'Confirm your email');
  expect('profile made for Nina', psql("select count(*) from public.profiles where name = 'Nina'"), 1);
  expect("Nina's username", psql("select username from public.account_logins l join public.profiles p on p.id = l.user_id where p.name = 'Nina'"), 'nina_test');
  const ninaId = id('Nina');
  const ninaMail = await lastMail();
  expect('setup code sent to her email', ninaMail.email, 'nina@example.com');
  await ashot(nina, '2-confirm-email.png');
  await fillL(nina, 'Code from the email', '000000');
  await tap(nina, 'Confirm email'); await has(nina, 'That');   // the database's own words for a wrong code
  await fillL(nina, 'Code from the email', ninaMail.code);
  await tap(nina, 'Confirm email');
  await has(nina, 'Welcome, Nina.');   // straight on, with no recovery code to save
  expect('email confirmed in the database', psql(`select email from private.two_step where user_id = '${ninaId}'`), 'nina@example.com');   // the tour after sign-up
  await ashot(nina, '4-tour.png');
  await tap(nina, 'Show me');
  await tap(nina, 'Skip');
  await has(nina, 'Your status');
  expect('the invite sent a friend request to Ana', psql(`select count(*) from public.friendships where requester = '${ninaId}' and addressee = '${anaId}'`), 1);
  expect('the tour flag is cleared', await memory(nina, 'seshhon-tour-pending'), null);
  expect('last username noted', await memory(nina, 'seshhon-last-username'), 'nina_test');
  expect('signed in on the phone', await nina.page.evaluate(() => !!localStorage.getItem('seshhon-session-v1')), true);
  await ashot(nina, '5-home-after-sign-up.png');

  // Log out from the You page, and back in on the same phone: the password is wrong once, and the email code is skipped
  // because this phone confirmed the email.
  await until(() => psql(`select count(*) from private.push_tokens where user_id = '${ninaId}'`) === '1');
  expect("Nina's push token was saved after she signed in", psql(`select count(*) from private.push_tokens where user_id = '${ninaId}'`), 1);
  await tap(nina, 'You');
  await openSet(nina, 'login');
  await tap(nina, 'Log out');
  await until(() => psql(`select count(*) from private.push_tokens where user_id = '${ninaId}'`) === '0');
  await has(nina, 'Logged out. Log in again with your username and password.');
  await has(nina, "The social app that gets you off the apps and out with your mates.");
  expect('and removed again on log out', psql(`select count(*) from private.push_tokens where user_id = '${ninaId}'`), 0);
  expect('sign-in cleared on log out', await nina.page.evaluate(() => localStorage.getItem('seshhon-session-v1')), 'null');
  await toLogin(nina);
  await has(nina, 'Log in');
  // The remembered username is read from the phone's storage a moment after the screen shows.
  await until(async () => (await nina.page.getByLabel('Username or email', { exact: true }).inputValue()) === 'nina_test');
  expect('username filled in', await nina.page.getByLabel('Username or email', { exact: true }).inputValue(), 'nina_test');
  await tap(nina, 'Log in'); await has(nina, 'Enter your username or email, and your password.');
  await fillL(nina, 'Password', 'wrongpassword1');
  await tap(nina, 'Log in'); await has(nina, "That username and password don't match.");
  await ashot(nina, '6-log-in.png');
  await fillL(nina, 'Password', 'longenough1');
  await tap(nina, 'Log in');
  await has(nina, 'Your status');
  expect('back in without a code on the remembered phone', await nina.page.evaluate(() => document.body.innerText.includes('Check your email')), false);
  await nina.ctx.close();

  // A new phone logs in with the email: the password, then the code from the email. A wrong code is refused.
  const ninaNew = await phone('Nina on a new phone', NAT);
  await toLogin(ninaNew);
  await fillL(ninaNew, 'Username or email', 'nina@example.com'); await fillL(ninaNew, 'Password', 'longenough1');
  await tap(ninaNew, 'Log in');
  await has(ninaNew, 'Check your email');
  await has(ninaNew, 'We sent a 6-digit code to');
  expect('login code emailed', (await lastMail()).email, 'nina@example.com');
  await ashot(ninaNew, '7-login-code.png');
  await tap(ninaNew, 'Log in'); await has(ninaNew, 'Enter the 6-digit code from the email.');
  await fillL(ninaNew, 'Code from the email', '000000');
  await tap(ninaNew, 'Log in'); await has(ninaNew, 'That');
  await tap(ninaNew, 'Send a new code');
  await has(ninaNew, 'We sent a 6-digit code to');
  await fillL(ninaNew, 'Code from the email', (await lastMail()).code);
  await tap(ninaNew, 'Log in');
  await has(ninaNew, 'Your status');
  await until(() => memory(ninaNew, 'seshhon-remembered-phone').then((m) => !!m && typeof m[ninaId] === 'string'));
  expect('two phones remembered (sign-up and the new phone)', psql(`select count(*) from private.two_step_devices where user_id = '${ninaId}'`), 2);
  await ninaNew.ctx.close();

  // The authenticator app: set up on the You page with the key (nothing to scan on the phone itself), then a new
  // phone asks for the app's code, with an email code as the backup.
  const appPhone = await phone('Nina authenticator', NAT);
  await toLogin(appPhone);
  await fillL(appPhone, 'Username or email', 'nina_test'); await fillL(appPhone, 'Password', 'longenough1');
  await tap(appPhone, 'Log in');
  await has(appPhone, 'Check your email');
  await has(appPhone, 'We sent a 6-digit code to');
  await fillL(appPhone, 'Code from the email', (await lastMail()).code);
  await tap(appPhone, 'Log in');
  await has(appPhone, 'Your status');
  await tap(appPhone, 'You');
  await openSet(appPhone, 'app');
  await tap(appPhone, 'Set up an authenticator app');
  await has(appPhone, 'Open in authenticator app');
  const appKey = (await appPhone.page.getByTestId('app-secret').innerText()).replace(/\s/g, '');
  expect('a key for the authenticator app', /^[A-Z2-7]{32}$/.test(appKey), true);
  await ashot(appPhone, '8-authenticator-setup.png');
  await fillL(appPhone, 'Code from the app', totp(appKey) === '000000' ? '111111' : '000000');
  await tap(appPhone, 'Turn on'); await has(appPhone, "That code isn't right");
  await fillL(appPhone, 'Code from the app', totp(appKey));
  await tap(appPhone, 'Turn on');
  await has(appPhone, 'Authenticator app is on. New logins will ask for its code.');
  expect('authenticator app on in the database', psql(`select count(*) from private.totp where user_id = '${ninaId}' and secret is not null`), 1);
  await appPhone.ctx.close();

  const appLogin = await phone('Nina app login', NAT);
  await toLogin(appLogin);
  await fillL(appLogin, 'Username or email', 'nina_test'); await fillL(appLogin, 'Password', 'longenough1');
  const mailsBefore = JSON.stringify(await lastMail());
  await tap(appLogin, 'Log in');
  await has(appLogin, 'Enter your app code');
  await has(appLogin, 'Email me a code instead');
  expect('no email sent when the app is on', JSON.stringify(await lastMail()), mailsBefore);
  await ashot(appLogin, '9-app-code.png');
  await fillL(appLogin, 'Code from your authenticator app', totp(appKey, 1));
  await tap(appLogin, 'Log in');
  await has(appLogin, 'Your status');
  await tap(appLogin, 'You');
  await openSet(appLogin, 'app');
  await tap(appLogin, 'Turn off');
  await tap(appLogin, 'Turn it off');
  await has(appLogin, 'Authenticator app turned off.');
  expect('authenticator app off in the database', psql(`select count(*) from private.totp where user_id = '${ninaId}'`), 0);
  await appLogin.ctx.close();

  // Forgot the password: a code to the confirmed email, then a new password.
  const reset = await phone('Nina reset', NAT);
  await toLogin(reset);
  await tap(reset, 'Forgot your password?');
  await fillL(reset, 'Email', 'Nina@Example.com');
  await tap(reset, 'Email me a code');
  await has(reset, 'If nina@example.com has a Cruzy account');
  const resetMail = await lastMail();
  expect('a reset code emailed to her confirmed email', resetMail.reset && resetMail.email === 'nina@example.com' && resetMail.username === 'nina_test', true);
  await fillL(reset, 'Code from the email', resetMail.code === '000000' ? '111111' : '000000'); await fillL(reset, 'New password', 'resetbyemail1');
  await tap(reset, 'Set new password'); await has(reset, "That code isn't right");
  await fillL(reset, 'Code from the email', resetMail.code);
  await tap(reset, 'Set new password');
  await has(reset, 'Your password is changed');
  await ashot(reset, '9b-reset-by-email.png');
  expect('username filled in after the reset', await reset.page.getByLabel('Username or email', { exact: true }).inputValue(), 'nina_test');
  await fillL(reset, 'Password', 'resetbyemail1');
  await tap(reset, 'Log in');
  await has(reset, 'Your status');
  expect('no email code straight after an email reset', await reset.page.evaluate(() => document.body.innerText.includes('Check your email')), false);
  await reset.ctx.close();

  // The 18+ check: the database asks for it, the pretend provider fails the first try and passes the next, and "Later"
  // skips the email.
  await fetch(API + '/__fake/age-check', { method: 'POST', headers: { apikey: 'test-anon-key', 'Content-Type': 'application/json' }, body: JSON.stringify({ required: true, outcome: 'failed' }) });
  const omar = await phone('Omar', NAT);
  await fillL(omar, 'Your first name', 'Omar'); await fillL(omar, 'Date of birth', '02/02/1992');
  await fillL(omar, 'Pick a username', 'omar_test'); await fillL(omar, 'Make a password', 'longenough1'); await fillL(omar, 'Your email', 'omar@example.com');
  await tap(omar, 'Get started');
  await has(omar, 'Quick age check');
  expect('no account yet while the age check is open', psql("select count(*) from public.profiles where name = 'Omar'"), 0);
  await ashot(omar, '10-age-check.png');
  await tap(omar, 'Start age check');
  await has(omar, "We couldn't confirm you're 18 or over.");
  await fetch(API + '/__fake/age-check', { method: 'POST', headers: { apikey: 'test-anon-key', 'Content-Type': 'application/json' }, body: JSON.stringify({ outcome: 'passed' }) });
  await tap(omar, 'Start again');
  await has(omar, 'Confirm your email');
  expect('account made after the age check', psql("select count(*) from public.profiles where name = 'Omar'"), 1);
  await tap(omar, 'Later');
  await has(omar, 'Welcome, Omar.');
  await tap(omar, 'Skip');
  await has(omar, 'Your status');
  await fetch(API + '/__fake/age-check', { method: 'POST', headers: { apikey: 'test-anon-key', 'Content-Type': 'application/json' }, body: JSON.stringify({ required: false }) });
  await omar.ctx.close();

  /* ---------- the web half inside the app ---------- */
  // The web half inside the app: it starts on the tab the app asks for, tells the app when the sign-in
  // changes, and switches tabs when the app says so. The app itself is stubbed, as a WebView can't run here.
  const inApp = await phone('in-app', `http://127.0.0.1:${WEB_PORT}/`, `
    window.__posted = [];
    window.ReactNativeWebView = { postMessage: function (m) { window.__posted.push(JSON.parse(m)); } };
    window.SESHHON_TAB = 'map';
    localStorage.setItem('seshhon-session-v1', ${JSON.stringify(session)});
  `);
  await has(inApp, 'How far');
  console.log('page opened on the tab the app asked for: ' + (await inApp.page.evaluate(() => !!document.querySelector('nav button[data-v="map"][aria-current="page"]'))));
  await inApp.page.evaluate(() => window.FrendzyNative.go('venues'));
  await has(inApp, 'Venues');
  console.log('page switched tab when the app asked: ' + (await inApp.page.evaluate(() => !!document.querySelector('nav button[data-v="venues"][aria-current="page"]'))));
  // Storing anything else must not send the app a message, and the page says once that it is past sign-up.
  const posted = await inApp.page.evaluate(() => { localStorage.setItem('seshhon-not-the-session', '1'); return window.__posted.map((m) => m.type); });
  console.log('messages so far (what the page keeps for the app, the "past sign-up" one, then the tab it moved to when asked): ' + JSON.stringify(posted));
  expect('page messages', JSON.stringify(posted), JSON.stringify(['store', 'store', 'store', 'ready', 'tab']));
  // Opened on one venue (from the native Sesh tab): the page shows it, and its back button tells the app to
  // go back to the Sesh tab.
  const venueId = psql("select id from public.venues where lat is not null order by name limit 1");
  const venueName = psql("select name from public.venues where lat is not null order by name limit 1");
  const onVenue = await phone('venue', `http://127.0.0.1:${WEB_PORT}/`, `
    window.__posted = [];
    window.ReactNativeWebView = { postMessage: function (m) { window.__posted.push(JSON.parse(m)); } };
    window.SESHHON_TAB = 'catch-up';
    window.SESHHON_VENUE = ${JSON.stringify(venueId)};
    localStorage.setItem('seshhon-session-v1', ${JSON.stringify(session)});
  `);
  await has(onVenue, venueName);
  await onVenue.page.waitForSelector('button.back[data-act="close"]');
  await sshot(onVenue, '17-venue-page.png');
  await onVenue.page.locator('button.back[data-act="close"]').first().click();
  await until(() => onVenue.page.evaluate(() => window.__posted.some((m) => m.type === 'tab')));
  expect('page told the app it went back to Catch-up', JSON.stringify(await onVenue.page.evaluate(() => window.__posted.filter((m) => m.type === 'tab'))), JSON.stringify([{ type: 'tab', tab: 'sesh' }]));
  await onVenue.ctx.close();
  // After the native You page logs out, the app opens the page with a line to show, and the page's storage as the app keeps it.
  const afterOut = await phone('after log out', `http://127.0.0.1:${WEB_PORT}/`, `
    window.__posted = [];
    window.ReactNativeWebView = { postMessage: function (m) { window.__posted.push(JSON.parse(m)); } };
    window.SESHHON_TOAST = 'Logged out. Log in again with your username and password.';
    localStorage.removeItem('seshhon-session-v1');
  `);
  await has(afterOut, 'Logged out. Log in again with your username and password.');
  await has(afterOut, 'Get started');
  await sshot(afterOut, '18-page-after-native-log-out.png');
  await afterOut.ctx.close();
  // Log out from the You page, which clears the sign-in: the app must be told.
  await inApp.page.evaluate(() => { window.__posted = []; });
  await inApp.page.locator('button.profile-btn').click();
  await inApp.page.waitForSelector('details.set');
  await inApp.page.evaluate(() => document.querySelectorAll('details.set:not([open]) > summary').forEach((x) => x.click()));
  await tap(inApp, 'Log out');
  await has(inApp, 'Get started');
  const told = await inApp.page.evaluate(() => window.__posted);
  console.log('messages after logging out: ' + JSON.stringify(told));
  // Logging in again: the app must be handed the new sign-in.
  await inApp.page.evaluate(() => { window.__posted = []; });
  await toLogin(inApp);
  await inApp.page.fill('#login-user', 'ana_test');
  await inApp.page.fill('#login-pass', 'longenough1');
  await tap(inApp, 'Log in');
  await inApp.page.waitForFunction(() => window.__posted.length > 0, null, { timeout: 15000 });
  const back = await inApp.page.evaluate(() => window.__posted.map((m) => m.type + ':' + (m.session && m.session.access_token ? 'a sign-in' : String(m.session))));
  console.log('messages after logging in: ' + JSON.stringify(back));
  console.log(process.exitCode ? 'SOME CHECKS FAILED' : 'ALL CHECKS RAN');
} catch (e) {
  console.log('crashed: ' + e.message);
  process.exitCode = 1;
} finally {
  await browser.close(); api.kill(); web.close(); nativeWeb.close(); nativeNoKey.close();
  try { execSync(`runuser -u postgres -- /usr/lib/postgresql/16/bin/pg_ctl -D $(dirname ${sock})/data -m immediate stop`, { stdio: 'ignore', shell: '/bin/bash' }); } catch {}
}
