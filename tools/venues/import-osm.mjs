// Builds supabase/venues/perth-osm.sql: every named going-out venue in greater Perth from OpenStreetMap
// (bars, pubs, nightclubs, beer gardens, live music and event venues, clubs, breweries, wineries,
// distilleries, restaurants and cafés, games and entertainment places, hotels and resorts), ready to paste into the Supabase SQL editor.
// Run: node tools/venues/import-osm.mjs            (downloads from the Overpass API)
//      node tools/venues/import-osm.mjs file.json  (uses an Overpass answer saved earlier)
// Data © OpenStreetMap contributors, under the Open Database Licence. The map already shows the credit.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(root, 'supabase/venues/perth-osm.sql');
// Suburb and town names with where they are, so the phone's map search finds "Wanneroo" as a place.
const PLACES_OUT = path.join(root, 'mobile/src/perthPlaces.ts');
// Greater Perth: Two Rocks in the north, Mandurah in the south, the coast in the west, the hills in the east.
const BBOX = [-32.65, 115.6, -31.45, 116.25];   // south, west, north, east
const KINDS = {
  bar: 'Bar', pub: 'Pub', nightclub: 'Nightclub', biergarten: 'Beer garden', music_venue: 'Live music venue',
  events_venue: 'Event venue', casino: 'Casino', karaoke_box: 'Karaoke', social_club: 'Club', restaurant: 'Restaurant', cafe: 'Cafe', cinema: 'Cinema'
};
const CRAFTS = { brewery: 'Brewery', winery: 'Winery', distillery: 'Distillery' };
// Games venues: escape rooms, arcades and the like by what they are, then clubs and centres by their sport.
const GAMES = { escape_game: 'Escape room', bowling_alley: 'Bowling', amusement_arcade: 'Arcade', miniature_golf: 'Mini golf', trampoline_park: 'Trampoline park' };
// Games places found by name (OpenStreetMap often tags them loosely): first match gives the kind.
const NAMED_GAMES = [[/hijinx/i, 'Games'], [/\baxe/i, 'Axe throwing'], [/darts/i, 'Darts'], [/bowl(s|ing) club/i, 'Lawn bowls'],
  [/billiard|snooker|pool (hall|club|lounge|bar)/i, 'Pool'], [/escape room|escape hunt|prison island/i, 'Escape room'], [/laser ?(tag|skirmish|zone)/i, 'Laser tag'],
  [/holey moley|archie brothers|timezone|kingpin|zone bowling|strike bowling|playtime|b lucky|dave ?(&|and) ?buster|intencity|funtastic/i, 'Games']];
const NAME_RE = 'hijinx|axe|darts|bowl(s|ing) club|billiard|snooker|pool (hall|club|lounge|bar)|escape room|escape hunt|prison island|laser|holey moley|archie brothers|timezone|kingpin|zone bowling|strike bowling|playtime|b lucky|dave ?(&|and) ?buster|intencity|funtastic';
// Big-name places that OpenStreetMap doesn't have yet (checked against the venue's own address). Kept on every refresh.
// Add one here when someone spots a missing venue: osm id 'hand/<short-name>' so a refresh updates it, never doubles it.
const HAND = [
  { osm: 'hand/dave-busters-clarkson', name: "Dave & Buster's", kind: 'Games (Arcade)', lat: -31.688434, lng: 115.719303, hours: null }   // 11/61 Key Largo Dr, Clarkson (opened May 2026)
];
const SPORTS = { axe_throwing: 'Axe throwing', darts: 'Darts', billiards: 'Pool', snooker: 'Pool', laser_tag: 'Laser tag', bowls: 'Lawn bowls', '10pin': 'Bowling', table_tennis: 'Table tennis', climbing: 'Climbing' };
const QUERY = `[out:json][timeout:180];(` +
  `nwr["amenity"~"^(${Object.keys(KINDS).join('|')})$"]["name"](${BBOX.join(',')});` +
  `nwr["craft"~"^(${Object.keys(CRAFTS).join('|')})$"]["name"](${BBOX.join(',')});` +
  `nwr["leisure"~"^(${Object.keys(GAMES).join('|')})$"]["name"](${BBOX.join(',')});` +
  `nwr["leisure"~"^(sports_centre|sports_hall)$"]["sport"~"(^|;)(${Object.keys(SPORTS).join('|')})(;|$)"]["name"](${BBOX.join(',')});` +
  `nwr["name"~"${NAME_RE}",i][~"^(amenity|leisure|club|shop|tourism)$"~"."](${BBOX.join(',')});` +
  `nwr["leisure"="sports_club"]["sport"~"(^|;)(${Object.keys(SPORTS).join('|')})(;|$)"]["name"](${BBOX.join(',')});` +
  `nwr["tourism"~"^(hotel|resort)$"]["name"](${BBOX.join(',')});` +
  `nwr["leisure"="resort"]["name"](${BBOX.join(',')});` +
  `node["place"~"^(city|town|suburb|village|quarter)$"]["name"](${BBOX.join(',')});` +
  `nwr["club"="sport"]["sport"~"(^|;)(${Object.keys(SPORTS).join('|')})(;|$)"]["name"](${BBOX.join(',')});` +
  `);out center tags;`;
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

async function download() {
  // The public Overpass servers are often busy (504). Try each a few times, waiting longer each round.
  for (let round = 0; round < 4; round++) {
    if (round) { console.error('Waiting ' + 30 * round + 's before trying again...'); await new Promise((r) => setTimeout(r, 30000 * round)); }
    const data = await tryServers();
    if (data) return data;
  }
  throw new Error('Could not reach OpenStreetMap. Try again later.');
}
async function tryServers() {
  for (const url of SERVERS) {
    try {
      const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: QUERY }), headers: { 'User-Agent': 'SeshOn venue import (github.com/skylark18756333/Seshhon)' } });
      if (res.ok) return await res.json();
      console.error(url + ' answered ' + res.status);
    } catch (e) { console.error(url + ' failed: ' + e.message); }
  }
  return null;
}

const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const clean = (s, max) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);

export function toRows(data) {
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
    else if (named && named !== 'Games' && /^(Bar|Pub|Cocktail bar)$/.test(kind)) kind += ' (' + named + ')';   // "Bar (Darts)": a bar and a games place
    // Hotels and resorts (most have a public bar or restaurant, like Joondalup Resort), when nothing else names them.
    if (!kind && (t.tourism === 'resort' || t.leisure === 'resort')) kind = 'Resort';
    else if (!kind && t.tourism === 'hotel') kind = 'Hotel';
    if (!name || !kind || typeof lat !== 'number' || typeof lng !== 'number') continue;
    if (lat < BBOX[0] || lat > BBOX[2] || lng < BBOX[1] || lng > BBOX[3]) continue;
    if (t.amenity === 'bar' && t.cocktails === 'yes') kind = 'Cocktail bar';
    if (t.amenity === 'restaurant' && t.cuisine) { const c = clean(t.cuisine.split(';')[0].replace(/_/g, ' '), 30); kind = 'Restaurant (' + c.charAt(0).toUpperCase() + c.slice(1) + ')'; }
    if (t.karaoke === 'yes' && kind !== 'Karaoke') kind += ' (Karaoke)';   // a pub or bar with a karaoke room
    const hours = clean(t.opening_hours, 255).replace(/[<>]/g, '') || null;
    rows.set(el.type + '/' + el.id, { osm: el.type + '/' + el.id, name, kind, lat: +lat.toFixed(6), lng: +lng.toFixed(6), hours });
  }
  for (const h of HAND) if (![...rows.values()].some((r) => r.name.toLowerCase() === h.name.toLowerCase() && Math.abs(r.lat - h.lat) < 0.01)) rows.set(h.osm, h);
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name) || a.osm.localeCompare(b.osm));
}

// Suburbs and towns (not venues): [name, lat, lng], one per name.
export function toPlaces(data) {
  const seen = new Map();
  for (const el of data.elements || []) {
    const t = el.tags || {};
    if (el.type !== 'node' || !t.place || !t.name || typeof el.lat !== 'number') continue;
    const name = clean(t.name, 60);
    if (!seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), [name, +el.lat.toFixed(4), +el.lon.toFixed(4)]);
  }
  return [...seen.values()].sort((a, b) => a[0].localeCompare(b[0]));
}
export function placesTs(places) {
  return '// Greater Perth suburbs and towns from OpenStreetMap (made by tools/venues/import-osm.mjs; do not edit by hand).\n' +
    '// Data © OpenStreetMap contributors, Open Database Licence. The map search uses these to find a place by name.\n' +
    'const PLACES: [string, number, number][] = [\n' + places.map((p) => '  ' + JSON.stringify(p) + ',').join('\n') + '\n];\nexport default PLACES;\n';
}

export function toSql(rows, when) {
  const lines = [
    '-- Greater Perth going-out venues from OpenStreetMap (' + rows.length + ' venues, downloaded ' + when + ').',
    '-- Paste this whole file into the Supabase SQL editor and press Run. Running it again with a newer copy',
    '-- updates names, positions and opening hours; it never deletes venues, never touches venues added by hand,',
    '-- and never overwrites hours that venue staff have set.',
    '-- Data © OpenStreetMap contributors, Open Database Licence (openstreetmap.org/copyright).',
    '-- (Generated by tools/venues/import-osm.mjs. Do not edit by hand.)',
    '',
    'alter table public.venues add column if not exists osm_id text;',
    'create unique index if not exists venues_osm_id_key on public.venues (osm_id);',
    'alter table public.venues add column if not exists opening_hours text;',
    'alter table public.venues add column if not exists hours_source text;',
    ''
  ];
  if (rows.length) {
    lines.push('insert into public.venues (osm_id, name, kind, lat, lng, opening_hours, hours_source) values');
    lines.push(rows.map((r) => '  (' + [q(r.osm), q(r.name), q(r.kind), r.lat, r.lng, r.hours ? q(r.hours) : 'null', r.hours ? "'osm'" : 'null'].join(', ') + ')').join(',\n'));
    // A venue marked as karaoke by hand (0075_karaoke_venues.sql) keeps that kind when OpenStreetMap doesn't say so.
    lines.push("on conflict (osm_id) do update set name = excluded.name, kind = case when venues.kind ~* 'karaoke' and excluded.kind !~* 'karaoke' then venues.kind else excluded.kind end, lat = excluded.lat, lng = excluded.lng,");
    lines.push("  opening_hours = case when venues.hours_source = 'staff' then venues.opening_hours else excluded.opening_hours end,");
    lines.push("  hours_source = case when venues.hours_source = 'staff' then 'staff' else excluded.hours_source end;");
  }
  lines.push('', "notify pgrst, 'reload schema';", '');
  return lines.join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const src = process.argv[2];
  const data = src ? JSON.parse(fs.readFileSync(src, 'utf8')) : await download();
  const rows = toRows(data);
  if (!src && rows.length < 50) throw new Error('Only ' + rows.length + ' venues came back, which looks wrong. Nothing was written.');
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, toSql(rows, new Date().toISOString().slice(0, 10)));
  const places = toPlaces(data);
  if (places.length > 50) fs.writeFileSync(PLACES_OUT, placesTs(places));
  console.log('Wrote ' + places.length + ' suburbs and towns to ' + path.relative(root, PLACES_OUT));
  const byKind = {};
  rows.forEach((r) => { const k = r.kind.replace(/ \(.*\)$/, ''); byKind[k] = (byKind[k] || 0) + 1; });
  console.log(rows.filter((r) => r.hours).length + ' of them have opening hours.');
  console.log('Wrote ' + rows.length + ' venues to ' + path.relative(root, OUT) + ': ' + Object.entries(byKind).sort((a, b) => b[1] - a[1]).map(([k, n]) => n + ' ' + k).join(', '));
}
