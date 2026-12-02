// Several simulated phones use the live web app at once, against a local test database.
// Run: node tools/live/check.mjs   (needs PostgreSQL 15+ and Playwright's Chromium)
import { chromium } from 'playwright';
import { spawn, execSync } from 'node:child_process';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '../..');
const API = 'http://127.0.0.1:54330', WEB_PORT = 54331;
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
const api = spawn('node', [path.join(here, 'fake-supabase.mjs'), sock, dbPort, '54330'], { stdio: 'inherit' });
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
const lastEmail = () => fetch('http://127.0.0.1:54330/__fake/last-email', { method: 'POST', headers: { apikey: 'test-anon-key' } }).then((r) => r.json());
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

try {
  const ana = await phone('Ana'), ben = await phone('Ben'), cam = await phone('Cam');

  console.log('Sign-up');
  await ana.page.goto(`http://127.0.0.1:${WEB_PORT}/`);
  await toJoin(ana); await ana.page.fill('#name', 'Ana'); await tap(ana, 'Get started');
  ok(await has(ana, 'Enter your date of birth'), 'cannot sign up without a date of birth');
  await ana.page.fill('#dob', '2015-06-01'); await tap(ana, 'Get started');
  ok(await has(ana, 'aged 18 and over') && (await ana.page.locator('#name').count()) === 0, 'an under-18 date of birth is turned away');
  await ana.page.reload(); 
  ok(await has(ana, 'aged 18 and over') && (await ana.page.locator('#name').count()) === 0, 'and stays turned away after a reload');
  await ana.page.evaluate(() => localStorage.clear()); await ana.page.reload();
  await toJoin(ana); await ana.page.fill('#name', 'Ana'); await ana.page.fill('#dob', '1995-04-12'); await tap(ana, 'Get started');
  ok(await has(ana, 'Pick a username of 3 to 20'), 'cannot sign up without a username');
  await ana.page.fill('#join-user', 'Ana_1'); await ana.page.fill('#join-pass', 'short'); await tap(ana, 'Get started');
  ok(await has(ana, 'at least 10 characters'), 'a short password is explained');
  await ana.page.fill('#join-pass', 'longenough1'); await tap(ana, 'Get started');
  ok(await has(ana, 'Enter your email address'), 'cannot sign up without an email');
  await ana.page.fill('#join-email', 'Ana@Example.com');
  if (process.env.SHOTS) { await ana.page.evaluate(() => { document.getElementById('join-error').hidden = true; }); await ana.page.screenshot({ path: process.env.SHOTS + '/sign-up.png', fullPage: true }); }
  await tap(ana, 'Get started');
  ok(await has(ana, 'Confirm your email') && await has(ana, 'a•••@example.com'), 'signing up sends a code to confirm the email, and only a hint of it is shown');
  ok((await lastEmail()).email === 'ana@example.com', 'the code goes to Ana\'s email');
  await ana.page.fill('#ec-code', '00000'); await tap(ana, 'Confirm email');
  ok(await has(ana, '6-digit code'), 'a short code is explained');
  await ana.page.fill('#ec-code', (await lastEmail()).code); await tap(ana, 'Confirm email');
  ok(await has(ana, 'Email confirmed') && !(await has(ana, 'recovery code', 500)), 'after confirming the email, sign-up is done, with no recovery code to save');
  ok(await has(ana, 'Welcome, Ana.'), 'the walkthrough opens straight after sign-up');
  ok(await ana.page.locator('#app[inert]').count() === 1, 'and the app behind it cannot be tapped');
  await tap(ana, 'Show me');
  ok(await has(ana, 'Slide to show you\'re up for it'), 'Next goes to the status step');
  await ana.page.reload();
  ok(await has(ana, 'Welcome, Ana.'), 'a reload part-way through shows the walkthrough again');
  for (let i = 0; i < 5; i++) await ana.page.locator('[data-tour="next"]').click();
  ok(await has(ana, "You're in control"), 'the last step is reached');
  await tap(ana, "Let's go");
  ok(await gone(ana, 'Welcome, Ana.') && (await ana.page.locator('#app[inert]').count()) === 0, "Let's go closes the walkthrough");
  await ana.page.reload();
  ok(await has(ana, 'Your status') && !(await has(ana, 'Welcome, Ana.', 1500)), 'and it does not come back after a reload');
  await tab(ana, 'You'); await tap(ana, 'Show the tour');
  ok(await has(ana, 'Welcome, Ana.'), 'the You page can show the walkthrough again');
  await ana.page.keyboard.press('Escape');
  ok(await gone(ana, 'Welcome, Ana.'), 'Escape closes it');
  await tab(ana, 'Home');
  ok(await has(ana, "You're red."), 'Ana signs up and starts Red');
  ok(await has(ana, 'Add your friends'), 'a new person is told to add friends');

  console.log('Invite links and friends');
  const anaLink = await inviteOf(ana);
  ok(/^\?invite=Q[A-Z0-9]{6,}/.test(anaLink), 'Ana gets a 7-day invite link: ' + anaLink);
  await signUp(ben, 'Ben', anaLink);
  await tab(ana, 'Home');
  ok(!(await has(ana, 'Ben wants to add you', 1500)), 'joining by the link needs no request to accept');
  ok(await has(ana, 'Friends are hidden while you\'re red'), 'Ben and Ana are friends straight away; Ana is Red so friends stay hidden');
  ok(await has(ben, 'Friends are hidden'), 'Ben sees he is friends with Ana (Red hides her)');

  await signUp(cam, 'Cam', anaLink);

  console.log('Status and privacy');
  await tap(ben, 'Green');
  ok(await has(ben, "You're green."), 'Ben goes Green');
  ok(!(await text(ana)).includes('Ben') || (await text(ana)).includes('hidden'), 'Ana is Red so she cannot see Ben');
  await tap(ana, 'Green');
    ok(await has(ana, 'Up for it now'), 'Ana goes Green and sees the friends list');
  const anaHome = await text(ana);
  ok(/Ben\s+Green/.test(anaHome), 'Ana sees Ben is Green');
  ok(/Cam\s+Red/.test(anaHome), 'Ana sees Cam as Red');
  ok((await cam.page.locator('.friend').count()) === 0 && !(await text(cam)).includes('Up for it now'), 'Cam (Red) cannot see Ana');
  await tap(cam, 'Amber');
  ok(await has(cam, 'Up for it now'), 'Cam goes Amber and sees friends');
  ok(/Ana\s+Green/.test(await text(cam)), 'Cam (Amber) sees Ana is Green');
  ok(await ana.page.waitForFunction(() => /Cam\s+Amber/.test(document.body.innerText), null, { timeout: 4000 }).then(() => true, () => false), 'Ana sees Cam Amber within a poll');

  console.log('Sesh');
  await tap(ana, 'Start a catch-up');
  ok(await has(ana, "Tonight's catch-up") && await has(ana, 'Where to?'), 'Ana starts a catch-up and sees venues');
  ok(await has(ana, 'Find more on the map') && await ana.page.locator('[data-act="vote"]').count() === 8 && await has(ana, 'Bodega Nine'), 'the vote list shows only the 8 nearest venues');
  await tab(ben, 'Sesh');
  ok(await has(ben, "Ana's catch-up"), 'Ben sees Ana\'s catch-up');
  await tap(ben, 'Join');
  ok(await has(ben, '2 in'), 'Ben joins: 2 in');
  await tab(cam, 'Sesh');
  ok(await has(cam, "Ana's catch-up"), 'Cam (Amber) sees the catch-up');
  await tap(cam, 'Join');
  ok(await has(cam, '3 in'), 'Cam joins: 3 in');

  const voteFor = async (p, venue) => { await p.page.locator('.card', { hasText: venue }).getByRole('button', { name: /Vote|Your vote/ }).click(); };
  await voteFor(ben, 'Bodega Nine');
  await voteFor(cam, 'Bodega Nine');
  await voteFor(ana, 'Lowtide Bar');
  ok(await has(ana, 'Lock in Bodega Nine'), 'two votes beat one: lock button names Bodega Nine');
  ok(!(await text(ben)).includes('Lock in'), 'only the organiser can lock in');
  await tap(ana, 'Lock in Bodega Nine');
  ok(await has(ben, 'Locked in', 10000) && (await text(ben)).includes('Bodega Nine'), 'Ben sees it locked in');

  console.log('Catch-up map');
  ok(await has(ana, 'Catch-up map') && await has(ana, 'Add stops from the map'), 'the catch-up has an empty Catch-up map to plan a crawl');
  const addStop = async (p, query, name) => {
    await tab(p, 'Map'); await p.page.fill('#venue-search', query); await has(p, '1 venue matches');
    await p.page.locator(`.leaflet-container .leaflet-marker-icon[title="${name}"]`).dispatchEvent('click');
    await tap(p, 'Add to the Catch-up map'); await has(p, 'Added to the Catch-up map');
    await p.page.locator('#map-pick [aria-label="Close"]').click();
    await p.page.fill('#venue-search', '');
  };
  await addStop(ana, 'bodega', 'Bodega Nine');
  await addStop(cam, 'lowtide', 'Lowtide Bar');
  await tab(cam, 'Sesh');
  ok(await has(cam, '2 stops') && await cam.page.locator('#crawl .stop-title').allInnerTexts().then((t) => t.join('|') === 'Bodega Nine|Lowtide Bar'), 'Cam sees both stops in order');
  ok(await cam.page.locator('#crawl .leaflet-marker-icon').count() === 2 && await cam.page.locator('#crawl .crawl-line').count() === 1, 'the stops are numbered pins joined by a line');
  ok(await cam.page.locator('[data-act="crawl-up"]').count() === 0 && await cam.page.locator('[data-act="crawl-remove"]').count() === 1, 'Cam cannot reorder, and can only remove the stop they added');
  await tab(ana, 'Sesh');
  await ana.page.getByRole('button', { name: 'Move Lowtide Bar earlier' }).click();
  ok(await cam.page.waitForFunction(() => [...document.querySelectorAll('#crawl .stop-title')].map((e) => e.innerText).join('|') === 'Lowtide Bar|Bodega Nine', null, { timeout: 4000 }).then(() => true, () => false), 'Ana moves Lowtide first and Cam sees the new order');
  await ana.page.getByRole('button', { name: 'Done with Lowtide Bar' }).click();
  ok(await has(cam, 'Next stop'), 'ticking off the first stop shows the next stop');
  ok(execSync(`psql -X -tA -h ${sock} -p ${dbPort} -U postgres -d postgres -c "select count(*) from public.crawl_stops"`, { encoding: 'utf8' }).trim() === '2', 'the stops are saved');

  console.log('Chat');
  const say = async (p, text) => { await p.page.fill('#chat-input', text); await tap(p, 'Send'); };
  await say(ben, 'Lowtide at 8?');
  ok(await has(ana, 'Lowtide at 8?') && await has(cam, 'Lowtide at 8?'), 'Ana and Cam see Ben\'s message');
  await cam.page.fill('#chat-input', 'half typed');
  await say(ana, 'Yes please');
  ok(await has(cam, 'Yes please'), 'Cam sees Ana\'s reply');
  ok((await cam.page.inputValue('#chat-input')) === 'half typed', 'Cam\'s half-typed message survives new messages arriving');
  await cam.page.fill('#chat-input', '');
  await cam.page.locator('.msg', { hasText: 'Lowtide at 8?' }).getByRole('button', { name: 'Report', exact: true }).click();
  await cam.page.locator('.msg', { hasText: 'Lowtide at 8?' }).getByRole('button', { name: 'Report', exact: true }).click();
  ok(await has(cam, 'Reported'), 'Cam reports a message');
  ok(execSync(`psql -X -tA -h ${sock} -p ${dbPort} -U postgres -d postgres -c "select count(*) from public.reports where message_body = 'Lowtide at 8?'"`, { encoding: 'utf8' }).trim() === '1', 'the report keeps a copy of the message');
  await cam.page.locator('.msg', { hasText: 'Lowtide at 8?' }).getByRole('button', { name: 'Block', exact: true }).click();
  await cam.page.locator('.msg', { hasText: 'Lowtide at 8?' }).getByRole('button', { name: 'Block', exact: true }).click();
  ok(await gone(cam, 'Lowtide at 8?'), 'Cam blocks Ben and his messages vanish for Cam');
  ok(await has(ana, 'Lowtide at 8?', 1500), 'Ana still sees Ben\'s message');
  await tab(cam, 'You');
  ok(await has(cam, 'Blocked people') && await has(cam, 'Unblock'), 'the blocked person appears under You');
  await tap(cam, 'Unblock');
  ok(await gone(cam, 'Blocked people'), 'Cam unblocks Ben');
  await tab(cam, 'Sesh');
  ok(await has(cam, 'Lowtide at 8?'), 'Ben\'s messages are back for Cam');
  await cam.page.screenshot({ path: path.join(copy, 'chat.png') });
  await tab(ben, 'Venues');
  ok(await has(ben, 'Bodega Nine') && await has(ben, 'Example venue'), 'the Venues tab lists the example venues');

  console.log('Venue map');
  ok(await ben.page.locator('.leaflet-container').count() === 0, 'the Venues tab is a plain list with no map');
  ok(await ben.page.locator('nav button:has-text("You")').count() === 0 && await ben.page.locator('button.profile-btn').count() === 1, 'You is a profile button at the top right, not a tab');
  const sent = [];
  ben.page.on('request', (r) => { if (r.url().startsWith(API)) sent.push(r.url() + ' ' + (r.postData() || '')); });
  await tab(ben, 'Map');
  ok(await has(ben, 'Choose where to look') && await ben.page.locator('.leaflet-container .leaflet-marker-icon.leaflet-interactive').count() === 0, 'no venues show until you choose where to look');
  await ben.page.evaluate(() => { document.getElementById('view').scrollTop = 0; });
  await ben.page.screenshot({ path: path.join(copy, 'map-choose.png') });
  await ben.page.fill('#venue-search', 'bodega');
  ok(await has(ben, '1 venue matches') && await ben.page.locator('.leaflet-container .leaflet-marker-icon.leaflet-interactive').count() === 1, 'searching finds a venue by name before choosing where to look');
  await ben.page.fill('#venue-search', 'live music');
  ok(await has(ben, 'The Paper Lantern') && !(await ben.page.locator('#search-results').innerText()).includes('Bodega Nine'), 'search matches venue kinds too');
  const below = async (a, b) => (await ben.page.locator(a).boundingBox()).y < (await ben.page.locator(b).boundingBox()).y;
  ok(await below('#search-results', '.leaflet-container'), 'search results show straight under the search box, above the map');
  await ben.page.waitForTimeout(5600);   // a background refresh must not wipe the search box
  ok(await ben.page.locator('#venue-search').inputValue() === 'live music', 'the search survives background refreshes');
  await ben.page.locator('#search-results').getByRole('button', { name: 'Show' }).first().click();
  ok(await ben.page.locator('#map-pick').count() === 1, 'Show puts a found venue under the map');
  await ben.page.evaluate(() => { document.getElementById('view').scrollTop = 0; });
  await ben.page.screenshot({ path: path.join(copy, 'map-search.png') });
  await ben.page.getByRole('button', { name: 'Clear search' }).click();
  await ben.page.locator('#map-pick').getByRole('button', { name: 'Close' }).click();
  ok(await has(ben, 'Choose where to look'), 'clearing the search hides the venues again');
  await ben.page.locator('.leaflet-container').click();   // tap the middle of the map
  ok(await has(ben, 'within 5 km of the pin'), 'tapping the map chooses where to look');
  const shown = Number(/(\d+) venues? within/.exec(await ben.page.locator('#venue-count').innerText())[1]);
  ok(shown > 0 && await ben.page.locator('.leaflet-container .leaflet-marker-icon.leaflet-interactive').count() === shown, 'the map shows a pin for each venue inside the radius: ' + shown);
  ok(await ben.page.locator('.leaflet-container .leaflet-marker-icon.leaflet-interactive').count() === 23, 'every venue with a position has a pin on the map');
  ok(await has(ben, 'away,'), 'venue cards say how far away they are');
  await ben.ctx.grantPermissions(['geolocation']);
  await ben.ctx.setGeolocation({ latitude: -32.0569, longitude: 115.7439 });   // Fremantle, about 16 km from the example venues
  await tap(ben, 'Near me');
  ok(await has(ben, '0 venues within 5 km of you') && await has(ben, '23 more further away'), 'Near me searches around the phone\'s location');
  await ben.page.locator('#radius').fill('25');
  ok(await has(ben, '23 venues within 25 km of you'), 'widening the radius brings the venues back');
  await ben.page.locator('#radius').fill('15');
  ok(await has(ben, '0 venues within 15 km'), 'narrowing the radius filters them out again');
  const mark = sent.length;
  await ben.page.waitForTimeout(1500);   // let a few background refreshes run
  const during = sent.slice(mark);
  ok(during.filter((x) => x.includes('/rpc/api_state')).length >= 2 && during.filter((x) => x.includes('/rpc/api_venues')).length === 0, 'background refreshes do not download the venues again');
  ok(await ben.page.locator('#radius').inputValue() === '15' && await has(ben, 'within 15 km of you'), 'the radius and location survive background refreshes');
  ok(!sent.some((x) => /-32\.05|115\.74/.test(x)), 'the phone\'s location is never sent to the server');
  ok(await ben.page.locator('.leaflet-container .me-mark').count() === 1, 'Near me shows you as a Me marker on your own map');
  ok(sent.some((x) => x.includes('/rpc/api_buzz')), 'the map asks which venues are busy, by counts only');
  await ben.page.locator('#radius').fill('25');
  const mapChip = (p, name) => p.page.evaluate((n) => { document.getElementById('view').scrollTop = 0; [...document.querySelectorAll('.map-chips .chip')].find((b) => b.textContent === n).click(); }, name);
  await mapChip(ben, 'Open now');
  ok(await ben.page.locator('.map-chips .chip', { hasText: 'Open now' }).getAttribute('aria-pressed') === 'true' && await has(ben, 'open now venue'), 'the Open now chip filters the venues');
  const openPins = await ben.page.locator('.leaflet-container .leaflet-marker-icon.leaflet-interactive').count();
  ok(openPins === Number(/(\d+) open now venues? within/.exec(await ben.page.locator('#venue-count').innerText())[1]), 'and the map shows a bubble for each open one: ' + openPins);
  await mapChip(ben, 'Open now');
  ok(await has(ben, '23 venues within 25 km of you'), 'tapping the chip again shows every venue');
  { // the traffic light in the header is the status switch, and the screen glows in that colour
    const before = await ben.page.evaluate(() => document.body.dataset.status);
    const other = before === 'thinking' ? 'Green' : 'Amber', otherKey = other === 'Green' ? 'on' : 'thinking';
    await ben.page.getByRole('button', { name: 'Switch to ' + other }).click();
    await ben.page.waitForFunction((k) => document.body.dataset.status === k && document.querySelector('.dots.switch [aria-pressed="true"]')?.getAttribute('data-v') === k, otherKey, { timeout: 6000 }).catch(() => {});
    ok(await ben.page.evaluate(() => document.body.dataset.status) === otherKey && await ben.page.locator('#venue-search').count() === 1, 'tapping a light in the header changes your status and keeps you on the map');
    await ben.page.getByRole('button', { name: 'Switch to ' + { on: 'Green', thinking: 'Amber', off: 'Red' }[before] }).click();
    await ben.page.waitForFunction((k) => document.body.dataset.status === k, before, { timeout: 6000 }).catch(() => {});
    ok(await ben.page.evaluate(() => document.body.dataset.status) === before, 'and back again');
  }
  await ben.page.locator('#radius').fill('25');
  await ben.page.evaluate(() => { document.getElementById('view').scrollTop = 0; });
  await ben.page.screenshot({ path: path.join(copy, 'venue-map.png') });
  await ben.page.evaluate(() => { document.getElementById('view').scrollTop = 0; });
  const pin = (p, name) => p.page.locator(`.leaflet-container .leaflet-marker-icon[title="${name}"]`).dispatchEvent('click');
  await pin(ben, 'Lowtide Bar');
  ok(await has(ben, 'No Frendzy ratings yet') && await has(ben, '4.4 ★ on Google Maps (120)'), 'the card under a pin shows Frendzy and Google ratings');
  await ben.page.getByRole('button', { name: 'Rate 5 stars' }).click();
  ok(await has(ben, '5.0 ★ on Frendzy (1)'), 'tapping a star on the card rates the venue');
  await pin(ben, 'Bodega Nine');
  ok(await has(ben, 'Open venue') && await ben.page.locator('#map-pick', { hasText: 'Bodega Nine' }).count() === 1, 'tapping a pin shows that venue under the map');
  ok(/(Open till|Closes soon|Opens) /.test(await ben.page.locator('#map-pick').innerText()), 'the picked venue says when it opens or closes');
  ok(await ben.page.locator('.pin-badge').count() >= 3, 'pins show an open or closed badge');
  await ben.page.screenshot({ path: path.join(copy, 'venue-pick.png') });
  await tap(ben, 'Open venue');
  ok(await has(ben, 'Rate this venue'), 'and Open venue opens its page');
  ok(/Tu-Su|Opening hours/.test(await text(ben)) && /(Open till|Closes soon|Opens) /.test(await text(ben)) && await has(ben, 'Mon') && await has(ben, 'Closed'), 'a venue page shows its opening hours and whether it is open');
  await tab(ben, 'Venues');

  console.log('Deals on the map, and events');
  ok(await ben.page.locator('nav button:has-text("Deals")').count() === 0 && await ben.page.locator('nav button:has-text("Events")').count() === 1, 'there is an Events tab and no Deals tab');
  await tab(ben, 'Events');
  ok(await has(ben, 'Live music tonight') && !(await text(ben)).includes('2-for-1 pizzas') && !(await text(ben)).includes('Happy hour'), 'Events lists events only, never food or drink deals');
  await tab(ben, 'Map');
  await pin(ben, 'Bodega Nine');
  ok(await has(ben, '2-for-1 pizzas'), 'a venue\'s deals show under the map when its pin is tapped');
  await pin(ben, 'Lowtide Bar');
  ok(await has(ben, 'Happy hour: 25% off house drinks') && !(await text(ben)).includes('2-for-1 pizzas'), 'tapping another pin shows that venue\'s deals instead');
  await pin(ben, 'Bodega Nine');
  const bodega = ben.page.locator('.deal-banner', { hasText: 'Test deal: free garlic bread' });
  await bodega.getByRole('button', { name: 'Use deal' }).click();
  ok(await has(ben, 'Show this to staff'), 'Ben gets a deal code screen');
  const code = await ben.page.locator('#code').innerText();
  ok(/^SESH-\d{4}$/.test(code), 'code looks right: ' + code);

  // make Ana staff at Bodega Nine (done by the organiser in the database, not in the app)
  const u = execSync(`psql -X -tA -h ${sock} -p ${dbPort} -U postgres -d postgres -c "select id from public.profiles where name='Ana'"`, { encoding: 'utf8' }).trim();
  execSync(`psql -X -q -h ${sock} -p ${dbPort} -U postgres -d postgres -c "insert into public.venue_staff (venue_id, user_id) values ('a0000000-0000-4000-8000-000000000002','${u}')"`);
  await tab(ana, 'Home'); await tab(ana, 'You');
  ok(await has(ana, 'Staff: confirm a deal code', 4000), 'staff section appears for Ana');
  await ana.page.fill('#staff-code', 'SESH-0000');
  await tap(ana, 'Confirm code');
  ok(await has(ana, 'code'), 'a wrong code shows an error');
  await ana.page.fill('#staff-code', code);
  await tap(ana, 'Confirm code');
  ok(await has(ana, 'Code confirmed'), 'staff confirm Ben\'s code');
  ok(await has(ben, 'Deal used', 4000), 'Ben\'s screen flips to "Deal used" by itself');
  await ana.page.fill('#staff-code', code); await tap(ana, 'Confirm code');
  ok(await has(ana, 'not valid') || await has(ana, 'already') || await has(ana, 'used') || await has(ana, 'expired'), 'a second use of the same code is refused: ' + (await ana.page.locator('#staff-error').innerText().catch(() => '?')));
  await tab(ana, 'Map');
  await ana.page.fill('#venue-search', 'bodega nine');
  await has(ana, '1 venue matches');
  await ana.page.evaluate(() => { document.getElementById('view').scrollTop = 0; });
  await ana.page.locator('.leaflet-container .leaflet-marker-icon[title="Bodega Nine"]').dispatchEvent('click');
  await tap(ana, 'Open venue');
  ok(await has(ana, 'You work here'), 'staff see a box to change their venue\'s hours');
  await ana.page.fill('#hours-input', 'whenever');
  await tap(ana, 'Save hours');
  ok(await has(ana, 'could not be read'), 'hours the app cannot read are refused');
  await ana.page.fill('#hours-input', 'Mo-Su 00:00-24:00');
  await tap(ana, 'Save hours');
  ok(await has(ana, 'Open 24 hours'), 'staff can change the hours and the venue updates');

  console.log('Ratings');
  await tap(ben, 'Rate Bodega Nine');
  await ben.page.getByRole('button', { name: '4 stars' }).click();
  ok(await has(ben, 'from 1 rating'), 'Ben rates 4 stars: "from 1 rating"');
  await ben.page.getByRole('button', { name: 'Good vibe' }).click();
  await ben.page.reload();
  await has(ben, 'Your status');
  await tab(ben, 'Map'); await ben.page.fill('#venue-search', 'bodega'); await has(ben, '1 venue matches'); await pin(ben, 'Bodega Nine'); await tap(ben, 'Open venue');
  ok(await ben.page.locator('button[aria-label="4 stars"][aria-pressed="true"]').count() === 1, 'rating and sign-in survive a page reload');

  console.log('Chat is erased');
  await tab(ana, 'Sesh');
  await tap(ana, 'End the catch-up');
  ok(await has(ana, 'Nobody has started one yet') || await has(ana, 'Start a catch-up'), 'Ana ends the catch-up');
  ok(execSync(`psql -X -tA -h ${sock} -p ${dbPort} -U postgres -d postgres -c "select count(*) from public.messages"`, { encoding: 'utf8' }).trim() === '0', 'every message is erased from the database');
  ok(execSync(`psql -X -tA -h ${sock} -p ${dbPort} -U postgres -d postgres -c "select count(*) from public.crawl_stops"`, { encoding: 'utf8' }).trim() === '0', 'the Catch-up map is erased with the catch-up');
  await tab(cam, 'Sesh');
  ok(await gone(cam, 'Yes please'), 'Cam no longer sees the chat');

  console.log('Going Red hides you');
  await tab(cam, 'Home');
  { // drag the knob across the switch from Amber to Red, like a finger would
    let box = null;   // the screen can redraw between finding the switch and measuring it, so measure until it holds still
    for (let i = 0; i < 20 && !box; i++) { await cam.page.waitForSelector('#status-slide'); box = await cam.page.locator('#status-slide').boundingBox(); }
    const y = box.y + box.height / 2;
    await cam.page.mouse.move(box.x + box.width / 2, y); await cam.page.mouse.down();
    for (let i = 1; i <= 8; i++) await cam.page.mouse.move(box.x + box.width / 2 + (box.width / 3) * i / 8, y);
    await cam.page.mouse.up();
  }
  ok(await has(cam, "You're red."), 'Cam slides the switch to Red');
  await tab(ana, 'Home');
  ok(await ana.page.waitForFunction(() => /Cam\s+Red/.test(document.body.innerText), null, { timeout: 4000 }).then(() => true, () => false), 'Ana sees Cam as Red after Cam slides to Red');

  console.log('Delete account');
  await tab(cam, 'You'); await tap(cam, 'Delete my account'); await tap(cam, 'Delete for good');
  ok(await has(cam, 'Get started'), 'Cam is deleted and back at the welcome screen');
  await tab(ana, 'Home');
  ok(await gone(ana, 'Cam', 5000), 'Cam disappears from Ana\'s friends');

  console.log('Women and non-binary mode, and blocking');
  await tab(ana, 'You'); await tap(ana, 'Woman');
  ok(await has(ana, 'Women and non-binary only'), 'Ana says she is a woman and is offered the mode');
  await tap(ana, 'Turn on');
  ok(await has(ana, 'Turn off') && await has(ana, 'Anyone else just sees you as red'), 'Ana turns on women-only mode');
  if (process.env.SHOTS) await ana.page.screenshot({ path: process.env.SHOTS + '/women-only.png', fullPage: true });
  await tab(ben, 'Home');
  ok(await ben.page.waitForFunction(() => /Ana\s+Red/.test(document.body.innerText), null, { timeout: 5000 }).then(() => true, () => false), 'Ben (no gender given) now sees Ana as Red');
  await tap(ana, 'Turn off');
  ok(await ben.page.waitForFunction(() => /Ana\s+Green/.test(document.body.innerText), null, { timeout: 5000 }).then(() => true, () => false), 'with it off, Ben sees Ana is Green again');
  await tap(ana, 'Rather not say');
  ok(await gone(ana, 'Women and non-binary only'), 'Ana can take her gender back off');
  const gus = await phone('Gus');
  await signUp(gus, 'Gus', anaLink);
  await tab(ana, 'Home');
  ok(await has(ana, 'Gus wants to add you'), 'Gus sends Ana a request');
  await tap(ana, 'Block'); await tap(ana, 'Block');
  ok(await gone(ana, 'Gus wants to add you'), 'Ana blocks Gus straight from the request');
  await tab(ana, 'You');
  ok(await has(ana, 'Blocked people') && /Gus/.test(await text(ana)), 'Gus is on Ana\'s blocked list');
  await ana.page.locator('.card', { hasText: 'Your friends' }).getByRole('button', { name: 'Block', exact: true }).click();
  await tap(ana, 'Block');
  ok(await has(ana, 'Blocked.'), 'Ana blocks Ben from her friends list');
  await tab(ben, 'You');
  ok(await gone(ben, 'Ana', 5000), 'Ana disappears from Ben\'s app');

  console.log('Deals switched off');
  dealsOn = false;
  const dan = await phone('Dan');
  await signUp(dan, 'Dan');
  ok((await dan.page.locator('nav button:has-text("Deals")').count()) === 0 && (await dan.page.locator('nav button:has-text("Venues")').count()) === 1, 'with deals off there is a Venues tab and no Deals tab');
  await tab(dan, 'Events');
  ok(await has(dan, 'Live music tonight') && await dan.page.getByRole('button', { name: 'Use deal' }).count() === 0, 'with deals off, events still show but cannot be redeemed');
  await tab(dan, 'Venues'); await dan.page.getByRole('button', { name: 'Open' }).first().click();
  ok(await has(dan, 'Rate this venue') && !(await text(dan)).includes('Deals here'), 'a venue page shows ratings but no deals');

  console.log('Third-party age check');
  const ageSet = (b) => fetch(API + '/__fake/age-check', { method: 'POST', headers: { apikey: 'test-anon-key', 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  await ageSet({ required: true, outcome: 'failed' });
  const eve = await phone('Eve');
  await eve.page.goto(`http://127.0.0.1:${WEB_PORT}/`);
  await toJoin(eve); await eve.page.fill('#name', 'Eve'); await eve.page.fill('#dob', '1999-02-03');
  await eve.page.fill('#join-user', 'eve_live'); await eve.page.fill('#join-pass', 'longenough1'); await eve.page.fill('#join-email', 'eve@example.com'); await tap(eve, 'Get started');
  ok(await has(eve, 'Quick age check') && await has(eve, 'Didit checks your age with a quick selfie'), 'with the check switched on, sign-up asks for the age check');
  await tap(eve, 'Start age check');
  ok(await has(eve, "couldn't confirm you're 18"), 'a failed check is explained and Eve is not let in');
  ok(!eve.page.url().includes('age_check'), 'the return address is tidied away');
  await ageSet({ outcome: 'pending' });
  await tap(eve, 'Start age check');
  ok(await has(eve, 'still being looked at'), 'a check still under review says so');
  await ageSet({ outcome: 'passed' });
  await tap(eve, "I've finished, check again");
  ok(await has(eve, "You're red."), 'once the check passes, Eve is signed up');
  ok(await has(eve, 'Welcome, Eve.'), 'and the walkthrough opens after the age check too');
  await skipTour(eve);
  await tab(eve, 'You');
  ok(await has(eve, 'Keep your account'), 'the password is never stored during the check, so the You page asks for it again');
  await tab(eve, 'Home');
  ok(await eve.page.evaluate(() => sessionStorage.getItem('seshhon-signup-waiting')) === null, 'the date of birth held during the check is cleared');
  await dan.page.reload();
  ok(await has(dan, 'Quick age check'), 'someone who joined before the check was switched on is asked to do it');
  await tap(dan, 'Start age check');
  ok(await has(dan, 'Your status'), 'and gets back in once they pass');
  await ageSet({ required: false });

  console.log('Username and password');
  const fay = await phone('Fay');
  await fay.page.goto(`http://127.0.0.1:${WEB_PORT}/`);
  await toJoin(fay); await fay.page.fill('#name', 'Fay'); await fay.page.fill('#dob', '1995-04-12');
  await fay.page.fill('#join-user', 'ANA_1'); await fay.page.fill('#join-pass', 'longenough1'); await fay.page.fill('#join-email', 'Fay@Example.com'); await tap(fay, 'Get started');
  ok(await has(fay, 'That username is taken'), 'a taken username is refused at sign-up');
  await fay.page.fill('#join-user', 'Fay_99'); await tap(fay, 'Get started');
  ok(await has(fay, 'Confirm your email'), 'Fay is asked to confirm her email');
  await fay.page.fill('#ec-code', (await lastEmail()).code); await tap(fay, 'Confirm email');
  await skipTour(fay);
  await tab(fay, 'You');
  ok(await has(fay, 'logged in as fay_99'), 'Fay sees her username');
  ok(await has(fay, 'need a code sent to f•••@example.com'), 'and that new logins need an email code');

  console.log('Add a friend by username');
  ok(await has(fay, 'Your username is fay_99'), 'Fay is shown the username to give friends');
  await fay.page.fill('#friend-user', 'nobody_here'); await tap(fay, 'Add');
  ok(await has(fay, 'No one with that username'), 'an unknown username finds no one');
  await fay.page.fill('#friend-user', '@Ana_1'); await tap(fay, 'Add');
  ok(await has(fay, 'Friend request sent to Ana'), 'Fay adds Ana by username');
  ok(await has(fay, 'Waiting for them to accept'), 'the request shows as waiting');
  if (process.env.SHOTS) await fay.page.locator('#add-friend').locator('xpath=..').screenshot({ path: process.env.SHOTS + '/add-friend.png' });
  await tab(ana, 'Home');
  ok(await has(ana, 'Fay wants to add you'), 'Ana gets Fay\'s request');
  await tap(ana, 'Accept');
  await tab(fay, 'You');
  ok(await gone(fay, 'Waiting for them to accept'), 'Fay and Ana are now friends');
  const fay2 = await phone('Fay on a new phone');
  await fay2.page.goto(`http://127.0.0.1:${WEB_PORT}/`);
  await toLogin(fay2);
  await fay2.page.fill('#login-user', 'fay_99'); await fay2.page.fill('#login-pass', 'wrongpassword');
  await tap(fay2, 'Log in');
  ok(await has(fay2, "don't match"), 'a wrong password is turned away');
  await fay2.page.evaluate(() => { document.getElementById('login-error').textContent = ''; });
  await tap(fay2, 'Log in');
  ok(await has(fay2, "don't match") && !(await has(fay2, "didn't go through", 300)), 'a second try straight away gets a fresh human check');
  await tap(fay2, 'Sign up'); await toLogin(fay2);   // a new screen gets a new check
  await fay2.page.fill('#login-user', 'fay_99'); await fay2.page.fill('#login-pass', 'longenough1');
  await tap(fay2, 'Log in');   // straight away: it waits for the human check instead of refusing
  ok(await has(fay2, 'Check your email') && await has(fay2, 'sent a 6-digit code to f•••@example.com'), 'the right password then asks for a code from her email');
  await fay2.page.reload();
  ok(await has(fay2, 'Check your email') && !(await has(fay2, 'Your status', 800)), 'reloading the page does not skip the code');
  ok(await fay2.page.evaluate(async () => {   // and the database itself refuses this login until the code is typed
    const s = JSON.parse(localStorage.getItem('seshhon-session-v1'));
    const r = await fetch('http://127.0.0.1:54330/rest/v1/rpc/api_state', { method: 'POST', headers: { apikey: 'test-anon-key', Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' }, body: '{}' });
    return !r.ok;
  }), 'the database gives nothing to a login still waiting for its code');
  await fay2.page.waitForTimeout(500);
  const loginCode = (await lastEmail()).code;
  await fay2.page.fill('#ts-code', loginCode === '123456' ? '654321' : '123456'); await tap(fay2, 'Log in');
  ok(await has(fay2, "isn't right"), 'a wrong code is turned away');
  await fay2.page.fill('#ts-code', loginCode); await tap(fay2, 'Log in');
  ok(await has(fay2, 'Your status'), 'Fay logs in on a new phone with her password and the emailed code');
  await tab(fay2, 'You');
  ok(await has(fay2, 'logged in as fay_99'), 'and it is the same account');
  await tap(fay2, 'Log out');
  ok(await has(fay2, 'New to Cruzy?'), 'logging out goes back to the Log in page');
  await toLogin(fay2);
  ok(await fay2.page.locator('#login-user').inputValue() === 'fay_99', 'next time, the username is already filled in');
  await fay2.page.fill('#login-pass', 'longenough1');
  await fay2.page.click('.peek');
  ok(await fay2.page.locator('#login-pass').getAttribute('type') === 'text', 'the eye button shows the password');
  await fay2.page.click('.peek');
  ok(await fay2.page.locator('#login-pass').getAttribute('type') === 'password', 'and hides it again');
  const emailsBefore = (await lastEmail()).code;
  await tap(fay2, 'Log in');
  ok(await has(fay2, 'Your status') && !(await has(fay2, 'Check your email', 300)), 'this phone was remembered, so logging back in skips the email code');
  ok((await lastEmail()).code === emailsBefore, 'and no code is emailed');
  await tab(fay2, 'You'); await tap(fay2, 'Change password');
  await fay2.page.fill('#save-pass', 'brandnewpass'); await tap(fay2, 'Save');
  ok(await has(fay2, 'Use your new password next time') && !(await has(fay2, 'recovery code', 300)), 'Fay changes her password, with no recovery code to save');
  await tap(fay2, 'Log out'); await toLogin(fay2);
  await fay2.page.fill('#login-pass', 'brandnewpass'); await tap(fay2, 'Log in');
  ok(await has(fay2, 'Check your email'), 'a new password means this phone needs an email code again');
  await fay2.page.waitForTimeout(500);
  await fay2.page.fill('#ts-code', (await lastEmail()).code); await tap(fay2, 'Log in');
  ok(await has(fay2, 'Your status'), 'and the new password works');

  console.log('Change email');
  execSync(`psql -X -q -h ${sock} -p ${dbPort} -U postgres -c "delete from private.two_step_sends"`);   // Fay has used her 5 emails this hour
  await tab(fay2, 'You');
  await tap(fay2, 'Change email');
  ok(await has(fay2, 'codes keep going to f•••@example.com'), 'changing the email keeps the old one until the new one is confirmed');
  await fay2.page.fill('#save-email', 'fay@new.example.com'); await tap(fay2, 'Send me a code');
  ok(await has(fay2, 'Confirm your email') && await has(fay2, 'f•••@new.example.com') && (await lastEmail()).email === 'fay@new.example.com', 'a code goes to the new email');
  await fay2.page.fill('#ec-code', (await lastEmail()).code); await tap(fay2, 'Confirm email');
  ok(await has(fay2, 'need a code sent to f•••@new.example.com'), 'new logins now need a code from the new email');

  console.log('Log in with email');
  await tap(fay2, 'Log out');
  await toLogin(fay2);
  ok(await has(fay2, 'Username or email'), 'the log-in form takes a username or an email');
  await fay2.page.fill('#login-user', 'nobody@example.com'); await fay2.page.fill('#login-pass', 'brandnewpass');
  await tap(fay2, 'Log in');
  ok(await has(fay2, "That email and password don't match."), 'an email with no account gets the same answer as a wrong password');
  await fay2.page.fill('#login-user', 'fay@new.example.com'); await fay2.page.fill('#login-pass', 'wrongpassword');
  await tap(fay2, 'Log in');
  ok(await has(fay2, "That email and password don't match."), 'a wrong password with Fay\'s email is turned away');
  await fay2.page.fill('#login-user', 'fay@example.com'); await fay2.page.fill('#login-pass', 'brandnewpass');
  await tap(fay2, 'Log in');
  ok(await has(fay2, "That email and password don't match."), 'her old email no longer logs in');
  await fay2.page.fill('#login-user', ' Fay@New.Example.com '); await fay2.page.fill('#login-pass', 'brandnewpass');
  await tap(fay2, 'Log in');
  ok(await has(fay2, 'Your status') || await has(fay2, 'Check your email'), 'her confirmed email and password log her in');
  if (await has(fay2, 'Check your email', 300)) { await fay2.page.fill('#ts-code', (await lastEmail()).code); await tap(fay2, 'Log in'); }
  await tab(fay2, 'You');
  ok(await has(fay2, 'logged in as fay_99'), 'and it is her account');

  console.log('Authenticator app');
  ok(await has(fay2, 'Authenticator app') && await has(fay2, 'Google Authenticator'), 'the You page offers an authenticator app');
  await tap(fay2, 'Set up an authenticator app');
  ok(await fay2.page.waitForSelector('.qr svg', { timeout: 4000 }).then(() => true, () => false), 'setting it up shows a QR code to scan');
  ok((await fay2.page.locator('a', { hasText: 'Open in authenticator app' }).getAttribute('href')).startsWith('otpauth://totp/Frendzy:fay_99?secret='), 'and a link that opens the authenticator app on this phone');
  const appKey = (await fay2.page.locator('#app-secret').innerText()).replace(/\s/g, '');
  ok(/^[A-Z2-7]{32}$/.test(appKey), 'and the key to type in by hand');
  if (process.env.SHOTS) await fay2.page.locator('[data-set="app"]').screenshot({ path: process.env.SHOTS + '/authenticator-setup.png' });
  const nowCode = totp(appKey);
  await fay2.page.fill('#app-code', nowCode === '000000' ? '111111' : '000000'); await tap(fay2, 'Turn on');
  ok(await has(fay2, "That code isn't right"), 'a wrong code doesn\'t turn it on');
  await fay2.page.fill('#app-code', nowCode); await tap(fay2, 'Turn on');
  ok(await has(fay2, 'Authenticator app is on'), 'the code from the app turns it on');
  const fay3 = await phone('Fay on a third phone');
  await fay3.page.goto(`http://127.0.0.1:${WEB_PORT}/`);
  await toLogin(fay3);
  await fay3.page.fill('#login-user', 'fay_99'); await fay3.page.fill('#login-pass', 'brandnewpass');
  const emailsBeforeApp = JSON.stringify(await lastEmail());
  await tap(fay3, 'Log in');
  ok(await has(fay3, 'Enter your app code') && await has(fay3, 'Email me a code instead'), 'a new phone now asks for the app\'s code, with email as a backup');
  ok(JSON.stringify(await lastEmail()) === emailsBeforeApp, 'and no email is sent unless she asks');
  await fay3.page.fill('#ts-code', nowCode); await tap(fay3, 'Log in');
  ok(await has(fay3, "isn't right"), 'the code already used to turn it on doesn\'t work again');
  await fay3.page.fill('#ts-code', totp(appKey, 1)); await tap(fay3, 'Log in');
  ok(await has(fay3, 'Your status'), 'a fresh code from the app logs her in');
  await tab(fay3, 'You');
  await tap(fay3, 'Turn off'); await tap(fay3, 'Turn it off');
  ok(await has(fay3, 'Authenticator app turned off') && await has(fay3, 'Set up an authenticator app'), 'she can turn it off again');
  await fay3.ctx.close();

  console.log('Forgot password by email');
  await tab(fay2, 'You'); await tap(fay2, 'Log out');
  await toLogin(fay2); await tap(fay2, 'Forgot your password?');
  const before = await lastEmail();
  await fay2.page.fill('#rs-email', 'nobody@example.com'); await tap(fay2, 'Email me a code');
  ok(await has(fay2, 'If nobody@example.com has a Frendzy account'), 'an email with no account gets the same answer');
  ok(JSON.stringify(await lastEmail()) === JSON.stringify(before), 'and nothing is sent');
  await tap(fay2, 'Use a different email, or send a new code');
  await fay2.page.fill('#rs-email', 'Fay@New.Example.com'); await tap(fay2, 'Email me a code');
  ok(await has(fay2, 'Code from the email'), 'her confirmed email gets a code');
  const reset = await lastEmail();
  ok(reset.reset && reset.email === 'fay@new.example.com' && reset.username === 'fay_99', 'the code goes to her confirmed email, for her username');
  await fay2.page.fill('#rn-code', reset.code === '000000' ? '111111' : '000000'); await fay2.page.fill('#rn-pass', 'resetbyemail1');
  await tap(fay2, 'Set new password');
  ok(await has(fay2, "That code isn't right"), 'a wrong code is turned away');
  await fay2.page.fill('#rn-code', reset.code); await tap(fay2, 'Set new password');
  ok(await has(fay2, 'Your password is changed') && await fay2.page.locator('#login-user').inputValue() === 'fay_99', 'the right code sets a new password and the log-in form has her username');
  await fay2.page.fill('#login-pass', 'resetbyemail1'); await tap(fay2, 'Log in');
  ok(await has(fay2, 'Your status') && !(await has(fay2, 'Check your email', 300)), 'and the new password works, without another email code straight after');

  console.log('Profile photos');
  const pim = await phone('Pim'), quin = await phone('Quin');
  await signUp(pim, 'Pim');
  const pmLink = await inviteOf(pim);
  await signUp(quin, 'Quin', pmLink);
  await tab(pim, 'Home');
  await tap(pim, 'Green'); await has(pim, 'Up for it now'); await tap(quin, 'Green');
  ok(await has(quin, 'Up for it now') && await quin.page.locator('.friend.face .pic').count() === 0, 'with no photo, a friend\'s circle shows their initial');
  await tab(pim, 'You');
  ok(await has(pim, 'Add a photo'), 'the You page offers to add a photo');
  // a 40 x 30 red PNG, so the square crop is tried too
  const png = await pim.page.evaluate(() => { const c = document.createElement('canvas'); c.width = 40; c.height = 30; const g = c.getContext('2d'); g.fillStyle = '#d33'; g.fillRect(0, 0, 40, 30); return c.toDataURL('image/png').split(',')[1]; });
  await pim.page.locator('#photo-file').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  ok(await pim.page.waitForSelector('button.profile-btn img.pic', { timeout: 6000 }).then(() => true, () => false), 'Pim adds a photo and his profile button shows it');
  await quin.page.reload(); await has(quin, 'Up for it now');
  ok(await quin.page.waitForFunction(() => document.querySelectorAll('.friend.face .pic').length === 1, null, { timeout: 4000 }).then(() => true, () => false), 'his friend Quin sees his photo on his circle');
  await tap(pim, 'Remove');
  ok(await pim.page.waitForSelector('button.profile-btn img.pic', { state: 'detached', timeout: 6000 }).then(() => true, () => false), 'Pim can remove his photo');

  console.log('Private catch-up');
  const rex = await phone('Rex');
  await signUp(rex, 'Rex', pmLink);
  await tab(pim, 'Home'); await has(pim, 'Rex wants to add you'); await tap(pim, 'Accept');
  await tap(rex, 'Green');
  await tab(pim, 'Sesh');
  await tap(pim, 'Start a private catch-up');
  ok(await has(pim, "Who's invited?") && await has(pim, 'Pick at least one friend'), 'Pim picks who comes to a private catch-up');
  await pim.page.locator('.pick-row', { hasText: 'Quin' }).click();
  ok(await has(pim, 'Start private catch-up with 1'), 'picking Quin counts one');
  if (process.env.SHOTS) await pim.page.screenshot({ path: process.env.SHOTS + '/private-pick.png' });
  await tap(pim, 'Start private catch-up with 1');
  ok(await has(pim, 'Only you and the 1 friend you picked can see it'), 'the catch-up says it is private');
  await tab(quin, 'Sesh');
  ok(await has(quin, "Private, you're invited"), 'Quin, who was picked, sees it');
  await tap(quin, 'Join');
  ok(await has(quin, 'Only the friends Pim picked can see it'), 'and joins it');
  await tab(rex, 'Sesh');
  ok(await has(rex, 'Nobody has started one yet') && !(await has(rex, "Pim's catch-up", 500)), 'Rex, a friend who was not picked, does not see it');
  await tab(pim, 'Sesh'); await tap(pim, 'Invite');
  await pim.page.locator('.pick-row', { hasText: 'Rex' }).click();
  ok(await pim.page.locator('.pick-row', { hasText: 'Quin' }).count() === 0, 'people already in it are not offered again');
  await tap(pim, 'Invite 1');
  ok(await has(pim, 'Only you and the 2 friends you picked can see it'), 'Pim invites Rex later');
  await rex.page.reload(); await tab(rex, 'Sesh');
  ok(await has(rex, "Private, you're invited"), 'and now Rex sees it');
  if (process.env.SHOTS) await pim.page.screenshot({ path: process.env.SHOTS + '/private-sesh.png' });

  console.log('Planned catch-up');
  await tab(quin, 'Sesh');
  await tap(quin, 'Plan a catch-up for later');
  ok(await has(quin, "When's it on?"), 'Quin opens the planner');
  const tomorrow8 = await quin.page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 1); const t = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + t(d.getMonth() + 1) + '-' + t(d.getDate()) + 'T20:00'; });
  await quin.page.fill('#plan-at', tomorrow8);
  if (process.env.SHOTS) await quin.page.screenshot({ path: process.env.SHOTS + '/plan-sesh.png' });
  await tap(quin, 'Plan it');
  ok(await has(quin, 'Tomorrow, 8:00 pm') && await has(quin, 'Start it now'), 'Quin plans a catch-up for 8 pm tomorrow');
  if (process.env.SHOTS) await quin.page.screenshot({ path: process.env.SHOTS + '/planned-sesh.png' });
  await tap(quin, 'Add a private pres address');
  await quin.page.fill('#pres-address', '7 Hidden Lane, Leederville');
  await quin.page.fill('#pres-time', '18:30');
  await tap(quin, 'Save');
  ok(await has(quin, '7 Hidden Lane, Leederville') && await has(quin, 'From 6:30 pm') && await has(quin, 'The people who are in see it from'), 'Quin adds a private pres address');
  if (process.env.SHOTS) await quin.page.screenshot({ path: process.env.SHOTS + '/pres-host.png' });
  await tab(pim, 'Sesh');
  ok(await has(pim, "Quin's catch-up") && await has(pim, 'Only you and the 2 friends you picked can see it'), 'Pim sees it under Planned, below his catch-up tonight');
  if (process.env.SHOTS) await pim.page.screenshot({ path: process.env.SHOTS + '/planned-list.png', fullPage: true });
  await tap(pim, "I'm in");
  await tap(pim, 'Open');
  ok(await has(pim, "Can't make it") && await has(pim, '2 in'), 'says he is in, and opens it');
  ok(await has(pim, "Quin added a private pres address") && !(await has(pim, '7 Hidden Lane', 500)), 'Pim knows there is a pres, but the address stays hidden until 4 hours before');
  if (process.env.SHOTS) await pim.page.screenshot({ path: process.env.SHOTS + '/pres-guest.png' });
  await tap(pim, 'All catch-ups');
  ok(await has(pim, 'Only you and the 2 friends you picked can see it'), 'and goes back to his catch-up tonight');
  await tap(quin, 'Start it now');
  ok(await has(quin, 'Live now') && await gone(quin, 'Start it now'), 'Quin starts it early and it goes live');
  // Once it is live it may be Pim's only sesh, and then the app opens it straight away.
  await tab(pim, 'Sesh'); if (!(await has(pim, 'Directions', 1500))) await tap(pim, 'Open');
  ok(await has(pim, '7 Hidden Lane, Leederville') && await has(pim, 'Directions'), 'once it is live, Pim, who is in, sees the pres address');
  ok(!(await has(rex, '7 Hidden Lane', 500)), 'Rex, who is not in, never sees it');

  console.log('Planning on any colour');
  await tab(rex, 'Home');
  await tap(rex, 'Switch to Red');
  await tap(rex, 'Plan a catch-up for later');
  ok(await has(rex, "When's it on?"), 'Rex, on red, opens the planner from Home');
  await tap(rex, 'Plan it');
  ok(await has(rex, 'Go green and start it now') && await has(rex, 'Planned'), 'and plans a catch-up without going green');
  if (process.env.SHOTS) await rex.page.screenshot({ path: process.env.SHOTS + '/red-plans.png' });
  await tab(pim, 'Sesh'); await tab(pim, 'Sesh');
  ok(await has(pim, "Rex's catch-up"), 'his friend Pim sees it under Planned');
  await tap(rex, 'Go green and start it now');
  ok(await has(rex, 'Live now') && await gone(rex, 'Go green and start it now'), 'starting it now switches Rex to green first');
  await tap(rex, 'Switch to Amber');
  ok(await has(rex, 'Your catch-up is on'), 'off green in a live catch-up, the app asks him to go green');
  await tap(rex, 'Go green');
  ok(await gone(rex, 'Your catch-up is on'), 'and the prompt goes once he does');

  ok(consoleErrors.length === 0, 'no script errors on any phone' + (consoleErrors.length ? ': ' + consoleErrors.join('; ') : ''));
  await ana.page.screenshot({ path: path.join(copy, 'ana.png') });
} catch (e) {
  fail++; console.log('  FAIL crashed: ' + e.message.split('\n')[0] + '\n' + String(e.stack).split('\n').filter((l) => l.includes('check.mjs')).slice(0, 2).join('\n'));
} finally {
  await browser.close(); api.kill(); web.close();
  try { execSync(`runuser -u postgres -- /usr/lib/postgresql/16/bin/pg_ctl -D $(dirname ${sock})/data -m immediate stop`, { stdio: 'ignore', shell: '/bin/bash' }); } catch {}
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
