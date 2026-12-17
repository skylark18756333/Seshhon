// Builds supabase/venues/au/<state>.json: every named going-out venue in Australia from OpenStreetMap, one file per
// state or territory (bars, pubs, nightclubs, beer gardens, live music and event venues, clubs, breweries, wineries,
// distilleries, restaurants and cafés, games and entertainment places, day-out activities like climbing, ice skating,
// karting and trampolines, gyms and yoga studios, hotels and resorts), plus
// mobile/src/auPlaces.ts (suburbs and towns for the map search). Load the files into the database with
// select private.import_au_fetch(); then a minute later select private.import_au_finish();  (migration 0088).
// Run: node tools/venues/import-osm.mjs                 (downloads every state from the Overpass API)
//      node tools/venues/import-osm.mjs wa file.json    (one state, from an Overpass answer saved earlier)
// Data © OpenStreetMap contributors, under the Open Database Licence. The map already shows the credit.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_DIR = path.join(root, 'supabase/venues/au');
// Suburb and town names with where they are, so the phone's map search finds "Wanneroo" or "Bondi" as a place.
const PLACES_OUT = path.join(root, 'mobile/src/auPlaces.ts');
// States and territories by their ISO code in OpenStreetMap (AU-NSW and so on).
const STATES = ['wa', 'nsw', 'vic', 'qld', 'sa', 'tas', 'act', 'nt'];
const KINDS = {
  bar: 'Bar', pub: 'Pub', nightclub: 'Nightclub', biergarten: 'Beer garden', music_venue: 'Live music venue',
  events_venue: 'Event venue', casino: 'Casino', karaoke_box: 'Karaoke', social_club: 'Club', restaurant: 'Restaurant', cafe: 'Cafe', cinema: 'Cinema'
};
const CRAFTS = { brewery: 'Brewery', winery: 'Winery', distillery: 'Distillery' };
// Games venues: escape rooms, arcades and the like by what they are, then clubs and centres by their sport.
const GAMES = { escape_game: 'Escape room', bowling_alley: 'Bowling', amusement_arcade: 'Arcade', miniature_golf: 'Mini golf' };
// Day-out activities (Sarah, 2026-12-17: rock climbing, ice skating and other fun things), kind "Activity (...)".
const ACTIVITIES = { trampoline_park: 'Trampolines', ice_rink: 'Ice skating', water_park: 'Water park' };
const ACT_SPORTS = { climbing: 'Climbing', karting: 'Karting', ice_skating: 'Ice skating', paintball: 'Paintball', trampoline: 'Trampolines', surfing: 'Surfing' };
// Gyms and yoga studios: on the map behind their own filter, off unless picked (Sarah, 2026-12-17).
const FIT_SPORTS = { yoga: 'Yoga studio', pilates: 'Yoga studio', fitness: 'Gym', crossfit: 'Gym' };
const NAMED_ACTS = [[/power ?play|go ?kart|karting/i, 'Activity (Karting)'], [/climb|bouldering|boulders\b/i, 'Activity (Climbing)'], [/ice (skating|arena|rink)|ice ?zoo/i, 'Activity (Ice skating)'],
  [/trampoline|flip ?out|bounce inc|latitude/i, 'Activity (Trampolines)'], [/paintball/i, 'Activity (Paintball)'], [/\byoga\b|pilates/i, 'Yoga studio']];
const ACT_RE = 'power ?play|go ?kart|karting|climb|bouldering|boulders|ice (skating|arena|rink)|ice ?zoo|trampoline|flip ?out|bounce inc|paintball|yoga|pilates';
// Games places found by name (OpenStreetMap often tags them loosely): first match gives the kind.
const NAMED_GAMES = [[/hijinx/i, 'Games'], [/\baxe/i, 'Axe throwing'], [/darts/i, 'Darts'], [/bowl(s|ing) club/i, 'Lawn bowls'],
  [/billiard|snooker|cue ?power|pool (hall|club|lounge|bar)|pool (&|and) snooker/i, 'Pool'], [/\bvr\b|virtual reality/i, 'VR'], [/escape room|escape hunt|prison island/i, 'Escape room'], [/laser ?(tag|skirmish|zone)/i, 'Laser tag'],
  [/holey moley|archie brothers|timezone|kingpin|zone bowling|strike bowling|playtime|b lucky|dave ?(&|and) ?buster|intencity|funtastic/i, 'Games']];
const NAME_RE = 'hijinx|axe|darts|bowl(s|ing) club|billiard|snooker|cue ?power|virtual reality|pool (hall|club|lounge|bar)|escape room|escape hunt|prison island|laser|holey moley|archie brothers|timezone|kingpin|zone bowling|strike bowling|playtime|b lucky|dave ?(&|and) ?buster|intencity|funtastic';
// Places OpenStreetMap doesn't have yet (checked against the venue's own website or listing). Kept on every refresh, and
// dropped automatically once OpenStreetMap has a venue of the same name close by. To add one someone reports missing
// (Admin > Feedback "Missing venue"): osm id 'hand/<short-name>', and either lat/lng or just the street address, which
// the refresh looks up on OpenStreetMap's free address search (Nominatim).
const HAND = [
  { osm: 'hand/dave-busters-clarkson', name: "Dave & Buster's", kind: 'Games (Arcade)', state: 'wa', lat: -31.688434, lng: 115.719303, hours: null },   // 11/61 Key Largo Dr, Clarkson (opened May 2026)
  // Positions from each venue's plus code (the street address search put Cue Power 800 m south, Sarah 2026-12-17).
  { osm: 'hand/cue-power-joondalup', name: 'Cue Power Pool & Snooker', kind: 'Games (Pool)', state: 'wa', lat: -31.74356, lng: 115.76019, hours: 'Mo-Th 11:00-24:00; Fr,Sa 11:00-01:00; Su 11:00-22:00' },   // 96 Winton Rd, Joondalup
  { osm: 'hand/powerplay-joondalup', name: 'PowerPlay Joondalup', kind: 'Activity (Karting)', state: 'wa', lat: -31.74094, lng: 115.76044, hours: 'Mo-Fr 10:00-21:00; Sa 09:00-21:00; Su 10:00-21:00' },   // 136 Winton Rd, Joondalup (go-karts)
  { osm: 'hand/timezone-zone-bowling-joondalup', name: 'Timezone & Zone Bowling Joondalup', kind: 'Games (Bowling)', state: 'wa', lat: -31.74244, lng: 115.76069, hours: null },   // 1/23 Franklin Ln, Joondalup (bowling, laser tag, arcade)
  { osm: 'hand/timezone-lakeside-joondalup', name: 'Timezone Lakeside Joondalup', kind: 'Games (Arcade)', state: 'wa', lat: -31.74406, lng: 115.76719, hours: null }   // Lakeside Joondalup, 420 Joondalup Dr
];
// Street address -> [lat, lng] for HAND places without a position. Nominatim asks for at most one look-up a second.
async function placeHand() {
  for (const h of HAND) {
    if (typeof h.lat === 'number' || !h.address) continue;
    await new Promise((r) => setTimeout(r, 1100));
    const tries = [h.address, h.address.replace(/^\d+[a-z]?\s+/i, '')];   // the street alone if the house number isn't known
    for (const q of tries) {
      try {
        const res = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=au&q=' + encodeURIComponent(q), { headers: { 'User-Agent': 'Cruzy venue import (github.com/skylark18756333/Seshhon)' } });
        const hit = res.ok ? (await res.json())[0] : null;
        if (hit) { h.lat = +(+hit.lat).toFixed(6); h.lng = +(+hit.lon).toFixed(6); break; }
      } catch (e) { /* try the next form */ }
    }
    if (typeof h.lat !== 'number') console.error('Could not find ' + h.name + ' at ' + h.address + '; left out this time.');
  }
}
const SPORTS = { axe_throwing: 'Axe throwing', darts: 'Darts', billiards: 'Pool', snooker: 'Pool', laser_tag: 'Laser tag', bowls: 'Lawn bowls', '10pin': 'Bowling', table_tennis: 'Table tennis' };
const ALL_SPORTS = Object.keys({ ...SPORTS, ...ACT_SPORTS, ...FIT_SPORTS }).join('|');
const queryFor = (st) => `[out:json][timeout:400];area["ISO3166-2"="AU-${st.toUpperCase()}"]["admin_level"="4"]->.s;(` +
  `nwr["amenity"~"^(${Object.keys(KINDS).join('|')})$"]["name"](area.s);` +
  `nwr["craft"~"^(${Object.keys(CRAFTS).join('|')})$"]["name"](area.s);` +
  `nwr["leisure"~"^(${Object.keys({ ...GAMES, ...ACTIVITIES }).join('|')}|fitness_centre)$"]["name"](area.s);` +
  `nwr["tourism"="theme_park"]["name"](area.s);` +
  `nwr["leisure"~"^(sports_centre|sports_hall|track)$"]["sport"~"(^|;)(${ALL_SPORTS})(;|$)"]["name"](area.s);` +
  `nwr["name"~"${ACT_RE}",i]["leisure"](area.s);` +
  `nwr["name"~"${NAME_RE}",i][~"^(amenity|leisure|club|shop|tourism)$"~"."](area.s);` +
  `nwr["leisure"="sports_club"]["sport"~"(^|;)(${Object.keys({ ...SPORTS, ...ACT_SPORTS }).join('|')})(;|$)"]["name"](area.s);` +
  `nwr["tourism"~"^(hotel|resort)$"]["name"](area.s);` +
  `nwr["leisure"="resort"]["name"](area.s);` +
  `node["place"~"^(city|town|suburb|village|quarter)$"]["name"](area.s);` +
  `nwr["club"="sport"]["sport"~"(^|;)(${Object.keys(SPORTS).join('|')})(;|$)"]["name"](area.s);` +
  `);out center tags;`;
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

async function download(st) {
  // The public Overpass servers are often busy (504). Try each a few times, waiting longer each round.
  for (let round = 0; round < 4; round++) {
    if (round) { console.error('Waiting ' + 30 * round + 's before trying again...'); await new Promise((r) => setTimeout(r, 30000 * round)); }
    const data = await tryServers(queryFor(st));
    if (data) return data;
  }
  throw new Error('Could not reach OpenStreetMap. Try again later.');
}
async function tryServers(query) {
  for (const url of SERVERS) {
    try {
      const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: query }), headers: { 'User-Agent': 'Cruzy venue import (github.com/skylark18756333/Seshhon)' } });
      if (res.ok) return await res.json();
      console.error(url + ' answered ' + res.status);
    } catch (e) { console.error(url + ' failed: ' + e.message); }
  }
  return null;
}

const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const clean = (s, max) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);

export function toRows(data, st = 'wa') {
  const rows = new Map();
  for (const el of data.elements || []) {
    const t = el.tags || {};
    const lat = el.lat ?? el.center?.lat, lng = el.lon ?? el.center?.lon;
    const name = clean(t.name, 80);
    const sport = String(t.sport || '').split(';').find((s) => SPORTS[s]);
    const named = (NAMED_GAMES.find(([re]) => re.test(name)) || [])[1];
    const game = GAMES[t.leisure] || (sport && SPORTS[sport]) || named;
    let kind = KINDS[t.amenity] || CRAFTS[t.craft] || '';
    // A games place wins over a plain "Club" (bowls clubs are often tagged as social clubs) or no kind at all.
    if (game && (!kind || kind === 'Club')) kind = game === 'Games' ? 'Games' : 'Games (' + game + ')';
    // Day-out activities, then gyms and yoga studios, for places nothing above names.
    const sports = String(t.sport || '').split(';');
    const actSport = sports.find((x) => ACT_SPORTS[x]), fitSport = sports.find((x) => FIT_SPORTS[x]);
    const act = ACTIVITIES[t.leisure] || (t.tourism === 'theme_park' && 'Theme park') || (actSport && ACT_SPORTS[actSport]);
    // A gym's name wins over a look-alike ("POWERPLAY Health and Fitness" isn't go-karts).
    const namedAct = /fitness|\bgym\b|health club/i.test(name) ? 'Gym' : (NAMED_ACTS.find(([re]) => re.test(name)) || [])[1];
    if (!kind || kind === 'Club') {
      if (act) kind = 'Activity (' + act + ')';
      else if (namedAct && (t.leisure || t.amenity || t.club || t.sport)) kind = namedAct;
      else if (fitSport) kind = FIT_SPORTS[fitSport];
      else if (t.leisure === 'fitness_centre') kind = 'Gym';
    }
    else if (named && named !== 'Games' && /^(Bar|Pub|Cocktail bar)$/.test(kind)) kind += ' (' + named + ')';   // "Bar (Darts)": a bar and a games place
    // Hotels and resorts (most have a public bar or restaurant, like Joondalup Resort), when nothing else names them.
    if (!kind && (t.tourism === 'resort' || t.leisure === 'resort')) kind = 'Resort';
    else if (!kind && t.tourism === 'hotel') kind = 'Hotel';
    if (!name || !kind || typeof lat !== 'number' || typeof lng !== 'number') continue;
    if (/\bclosed\b|^\(?(former|ex)\b|\bdemolished\b/i.test(name) || t['disused'] === 'yes') continue;   // "(CLOSED) Globe Hotel" and the like
    if (t.amenity === 'bar' && t.cocktails === 'yes') kind = 'Cocktail bar';
    if (t.amenity === 'restaurant' && t.cuisine) { const c = clean(t.cuisine.split(';')[0].replace(/_/g, ' '), 30); kind = 'Restaurant (' + c.charAt(0).toUpperCase() + c.slice(1) + ')'; }
    if (t.karaoke === 'yes' && kind !== 'Karaoke') kind += ' (Karaoke)';   // a pub or bar with a karaoke room
    const hours = clean(t.opening_hours, 255).replace(/[<>]/g, '') || null;
    rows.set(el.type + '/' + el.id, { osm: el.type + '/' + el.id, name, kind, lat: +lat.toFixed(6), lng: +lng.toFixed(6), hours });
  }
  const same = (a, b) => { const f = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); return f(a).startsWith(f(b).split(' ').slice(0, 2).join(' ')); };
  for (const h of HAND) if (h.state === st && typeof h.lat === 'number' && ![...rows.values()].some((r) => same(r.name, h.name) && Math.abs(r.lat - h.lat) < 0.01)) rows.set(h.osm, { osm: h.osm, name: h.name, kind: h.kind, lat: h.lat, lng: h.lng, hours: h.hours });
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name) || a.osm.localeCompare(b.osm));
}

// Suburbs and towns (not venues): [name, lat, lng], one per name.
export function toPlaces(data, st = 'wa') {
  const seen = new Map();
  for (const el of data.elements || []) {
    const t = el.tags || {};
    if (el.type !== 'node' || !t.place || !t.name || typeof el.lat !== 'number') continue;
    const name = clean(t.name, 60) + ', ' + st.toUpperCase();   // "Richmond, VIC" and "Richmond, NSW" are different places
    if (!seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), [name, +el.lat.toFixed(4), +el.lon.toFixed(4)]);
  }
  return [...seen.values()].sort((a, b) => a[0].localeCompare(b[0]));
}
export function placesTs(places) {
  return '// Australian suburbs and towns from OpenStreetMap (made by tools/venues/import-osm.mjs; do not edit by hand).\n' +
    '// Data © OpenStreetMap contributors, Open Database Licence. The map search uses these to find a place by name.\n' +
    'const PLACES: [string, number, number][] = [\n' + places.map((p) => '  ' + JSON.stringify(p) + ',').join('\n') + '\n];\nexport default PLACES;\n';
}

// One state's file for private.import_au_finish() (migration 0088): rows are [osm_id, name, kind, lat, lng, hours].
// It must start with {"cruzy_venues": so the database knows it from any other download. One venue per line.
export function toJson(rows, st, when) {
  return '{"cruzy_venues":1,"state":' + JSON.stringify(st) + ',"downloaded":' + JSON.stringify(when) + ',"count":' + rows.length + ',"rows":[\n' +
    rows.map((r) => JSON.stringify([r.osm, r.name, r.kind, r.lat, r.lng, r.hours || null])).join(',\n') + '\n]}\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [one, src] = process.argv.slice(2);
  const when = new Date().toISOString().slice(0, 10);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  let places = [];
  const failed = [];
  await placeHand();
  for (const st of one ? [one] : STATES) {
    if (!one && st !== STATES[0]) await new Promise((r) => setTimeout(r, 15000));   // go easy on the shared Overpass servers
    let data;
    try { data = src ? JSON.parse(fs.readFileSync(src, 'utf8')) : await download(st); } catch (e) {
      // One busy state doesn't stop the rest: its file stays as it was, and the next run tries again.
      console.error(st.toUpperCase() + ' skipped: ' + e.message); failed.push(st); continue;
    }
    const rows = toRows(data, st);
    if (!src && rows.length < 50) throw new Error(st + ': only ' + rows.length + ' venues came back, which looks wrong. Nothing was written.');
    fs.writeFileSync(path.join(OUT_DIR, st + '.json'), toJson(rows, st, when));
    places = places.concat(toPlaces(data, st));
    const byKind = {};
    rows.forEach((r) => { const k = r.kind.replace(/ \(.*\)$/, ''); byKind[k] = (byKind[k] || 0) + 1; });
    console.log(st.toUpperCase() + ': ' + rows.length + ' venues (' + rows.filter((r) => r.hours).length + ' with hours): ' + Object.entries(byKind).sort((a, b) => b[1] - a[1]).map(([k, n]) => n + ' ' + k).join(', '));
  }
  // Only a full run rewrites the search list, so a one-state test never drops the other states' suburbs.
  if (failed.length) console.error('Not downloaded this time: ' + failed.join(', '));
  if (failed.length === (one ? 1 : STATES.length)) process.exit(1);
  // A state that failed keeps its suburbs from the last good run.
  if (!one && failed.length && fs.existsSync(PLACES_OUT)) {
    const old = [...fs.readFileSync(PLACES_OUT, 'utf8').matchAll(/^  (\[.*\]),$/gm)].map((m) => JSON.parse(m[1]));
    places = places.concat(old.filter((p) => failed.some((st) => p[0].endsWith(', ' + st.toUpperCase()))));
  }
  if (!one && places.length > 500) {
    places.sort((a, b) => a[0].localeCompare(b[0]));
    fs.writeFileSync(PLACES_OUT, placesTs(places));
    console.log('Wrote ' + places.length + ' suburbs and towns to ' + path.relative(root, PLACES_OUT));
  }
}
