// Pulls real, upcoming events for each Australian city from the Ticketmaster Discovery API and saves them as
// supabase/events/au.json. Migration 0094's private.import_events_fetch()/finish() (run weekly by pg_cron) loads that
// file into public.events. Only real listings: every row keeps Ticketmaster's own event page as its source link.
// Needs the TICKETMASTER_KEY secret (free "Consumer Key" from developer.ticketmaster.com). Node 22, no packages.
import { writeFileSync, mkdirSync } from 'node:fs';

const KEY = process.env.TICKETMASTER_KEY;
if (!KEY) { console.error('TICKETMASTER_KEY is not set (GitHub > Settings > Secrets > Actions).'); process.exit(1); }

// City, its time zone, where to search from and how far.
const CITIES = [
  ['Perth', 'Australia/Perth', -31.95, 115.86, 60],
  ['Sydney', 'Australia/Sydney', -33.87, 151.21, 60],
  ['Melbourne', 'Australia/Melbourne', -37.81, 144.96, 60],
  ['Brisbane', 'Australia/Brisbane', -27.47, 153.03, 50],
  ['Gold Coast', 'Australia/Brisbane', -28.02, 153.40, 35],
  ['Adelaide', 'Australia/Adelaide', -34.93, 138.60, 50],
  ['Canberra', 'Australia/Sydney', -35.28, 149.13, 40],
  ['Hobart', 'Australia/Hobart', -42.88, 147.33, 50],
  ['Darwin', 'Australia/Darwin', -12.46, 130.84, 50],
  ['Newcastle', 'Australia/Sydney', -32.93, 151.78, 35]
];
const DAYS = 90;          // how far ahead
const PER_CITY = 400;     // most listings kept per city (soonest first)

// Never list drinks promos (WA liquor rules, Cruzy never rewards drinking) or ticket add-ons that aren't events.
const SKIP = /\b(parking|car ?park|upgrade|vip (package|experience)|hospitality package|gift ?card|voucher|bottomless|drinks? package|happy hour|shuttle|bus (ticket|transfer)|merch|locker|camping (pass|site)|add-?on|season (ticket|membership)|membership)\b/i;
const BIG = /arena|stadium|oval|bowl|showground|park|opera|concert hall|centre|center|theatre|theater|entertainment|domain|gardens/i;

function kindOf(e, venue) {
  const c = (e.classifications || [])[0] || {};
  const seg = c.segment?.name || '', genre = c.genre?.name || '', sub = c.subGenre?.name || '';
  const name = e.name || '';
  if (/festival/i.test(name)) return 'Festival';
  if (seg === 'Sports') return 'Sport';
  if (seg === 'Music') return BIG.test(venue) ? 'Concert' : 'Gig';
  if (seg === 'Arts & Theatre') {
    if (/comedy/i.test(genre + sub)) return 'Comedy';
    if (/ballet/i.test(name + genre + sub)) return 'Ballet';
    if (/fine art|museum/i.test(genre)) return 'Art';
    return 'Theatre';
  }
  return 'Other';
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function page(city, n) {
  const [, , lat, lng, km] = city;
  const now = new Date(); const until = new Date(now.getTime() + DAYS * 864e5);
  const iso = (d) => d.toISOString().replace(/\.\d+Z$/, 'Z');
  const q = new URLSearchParams({ apikey: KEY, countryCode: 'AU', latlong: `${lat},${lng}`, radius: String(km), unit: 'km',
    locale: '*', size: '200', page: String(n), sort: 'date,asc', startDateTime: iso(now), endDateTime: iso(until) });
  for (let tries = 0; tries < 4; tries++) {
    const res = await fetch('https://app.ticketmaster.com/discovery/v2/events.json?' + q);
    if (res.status === 429) { await sleep(2000 * (tries + 1)); continue; }
    if (!res.ok) throw new Error(`${city[0]} page ${n}: HTTP ${res.status}`);
    return res.json();
  }
  throw new Error(`${city[0]} page ${n}: rate limited`);
}

const rows = []; const counts = {}; const ids = new Set();
for (const city of CITIES) {
  const seen = new Set(); let kept = 0;
  for (let n = 0; n < 5 && kept < PER_CITY; n++) {   // the API stops at 1000 results (5 pages of 200)
    const j = await page(city, n); await sleep(300);
    const list = j?._embedded?.events || [];
    for (const e of list) {
      const v = (e._embedded?.venues || [])[0] || {};
      const st = e.dates?.start || {};
      const status = e.dates?.status?.code || '';
      if (!e.id || !e.url || !st.localDate || SKIP.test(e.name || '') || /cancel|postpon/i.test(status)) continue;
      if (st.dateTBA || ids.has(e.id)) continue;   // no date yet, or already found from a nearby city
      const venue = String(v.name || '').trim();
      const key = `${(e.name || '').toLowerCase()}|${st.localDate}|${venue.toLowerCase()}`;
      if (seen.has(key)) continue;   // the same show listed twice (e.g. a resale copy)
      seen.add(key); ids.add(e.id);
      const lat = Number(v.location?.latitude), lng = Number(v.location?.longitude);
      const kind = kindOf(e, venue);
      rows.push({
        id: 'tm:' + e.id,
        title: String(e.name).trim().slice(0, 120),
        kind,
        place: [venue, v.city?.name].filter(Boolean).join(', ').slice(0, 120) || city[0],
        venue,
        lat: Number.isFinite(lat) && lat !== 0 ? Math.round(lat * 1e5) / 1e5 : null,
        lng: Number.isFinite(lng) && lng !== 0 ? Math.round(lng * 1e5) / 1e5 : null,
        day: st.localDate, time: st.timeTBA || st.noSpecificTime ? null : (st.localTime || null),
        end_day: e.dates?.end?.localDate || null, end_time: e.dates?.end?.localTime || null,
        tz: v.timezone || city[1],
        hours: kind === 'Festival' ? 8 : 3,
        url: e.url
      });
      kept++;
      if (kept >= PER_CITY) break;
    }
    if (!j?.page || n + 1 >= j.page.totalPages) break;
  }
  counts[city[0]] = kept;
  console.log(city[0], kept);
}
mkdirSync('supabase/events', { recursive: true });
// The file starts with {"cruzy_events": so the database can tell it apart from other downloads.
writeFileSync('supabase/events/au.json', JSON.stringify({ cruzy_events: 1, counts, rows }) + '\n');
console.log('Saved', rows.length, 'events');
