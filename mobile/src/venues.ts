// Venues for the Sesh tab: the list (api_venues), where each one is (venue_pins), their opening hours and how
// far away they are. Ported from loadVenues, loadPins, km, hoursLine, fmtKm, awayText, leaderOf and votePicks
// in docs/app.js. The opening-hours reader is docs/hours.js itself, copied in by scripts/bundle-web.mjs.
import * as Location from 'expo-location';
import { useEffect, useState } from 'react';
import { loadPins, loadVenues, loadVenuesById, loadVenuesIn, type Sesh, type Venue } from './api';
import { MAP_CENTRE, RADIUS_KM, zoneAt } from './config';

type Hours = { parse: (text: string) => unknown; status: (h: unknown, dow: number, min: number) => { open: boolean; soon?: boolean; text: string } | null };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const SeshHours: Hours = require('../web/hours.generated.js');

/* ---------- kept for the whole time the app is open, like VENUES and pins in the web app ---------- */
// Cruzy covers all of Australia, far too many venues for one download, so venues load by area: the half-degree
// squares (about 50 km) around where the map is looking (api_venues_in, migration 0088). The squares are worked
// out here on the phone; the database only hears which squares, never where you are, and keeps nothing.
let venues: Venue[] | null = null;
let venuesAt = 0;
let byId: Record<string, Venue> = {};
let pins: Record<string, [number, number]> | null = null;
let asking: Promise<void> | null = null;
let legacy = false;   // the database is older than 0088: the old greater-Perth list instead
const areaAt: Record<string, number> = {};   // area -> when it was loaded
const extra: Record<string, Venue> = {};   // venues fetched one by one (a catch-up's pick in another city)
let lookAt: [number, number] | null = null;   // where the map was last looking
const MAX_AREAS = 12;   // more than this and the farthest areas are let go, so memory stays small
const listeners = new Set<() => void>();

export function areaOf(at: [number, number]): string { return Math.floor(at[0] * 2) + ':' + Math.floor(at[1] * 2); }
// The squares that a 25 km circle (the biggest "How far") around this spot can reach: at most four.
export function areasAround(at: [number, number]): string[] {
  const keys = new Set<string>();
  const lat = 25 / 111.2, lng = lat / Math.max(0.3, Math.cos((at[0] * Math.PI) / 180));   // 25 km in degrees
  [-lat, 0, lat].forEach((dLat) => [-lng, 0, lng].forEach((dLng) => keys.add(areaOf([at[0] + dLat, at[1] + dLng]))));
  return [...keys];
}
function centreOfArea(a: string): [number, number] { const [y, x] = a.split(':').map(Number); return [(y + 0.5) / 2, (x + 0.5) / 2]; }
function where(): [number, number] { return lookAt || here || MAP_CENTRE; }

function rebuild() {
  byId = {}; pins = {};
  const all: Venue[] = [];
  const add = (v: Venue) => {
    if (byId[v.id]) return;
    byId[v.id] = v; all.push(v);
    if (typeof v.lat === 'number' && typeof v.lng === 'number') pins![v.id] = [v.lat, v.lng];
  };
  Object.keys(store).forEach((a) => store[a].forEach(add));
  Object.keys(extra).forEach((id) => add(extra[id]));
  venues = all.sort((a, b) => a.name.localeCompare(b.name));
}
const store: Record<string, Venue[]> = {};   // area -> its venues ('' holds venues with no pin yet)

function fetchLegacy(): Promise<void> {
  return Promise.all([loadVenues(), loadPins().catch(() => ({} as Record<string, [number, number]>))]).then(([list, p]) => {
    Object.keys(store).forEach((k) => delete store[k]);
    store.perth = list.map((v) => (p[v.id] ? { ...v, lat: p[v.id][0], lng: p[v.id][1] } : v));
    rebuild();
  });
}
function fetchAreas(force: boolean): Promise<void> {
  const now = Date.now();
  const want = areasAround(where());
  const need = want.filter((a) => force || !areaAt[a] || now - areaAt[a] > 5 * 60000);
  if (!need.length) return Promise.resolve();
  return loadVenuesIn(need).then((list) => {
    need.forEach((a) => { store[a] = []; areaAt[a] = now; });
    store[''] = [];
    list.forEach((v) => {
      const a = typeof v.lat === 'number' && typeof v.lng === 'number' ? areaOf([v.lat, v.lng]) : '';
      (store[a] = store[a] || []).push(v);
    });
    // Let go of the farthest areas once there are too many, so the phone doesn't fill up with the whole country.
    const held = Object.keys(areaAt);
    if (held.length > MAX_AREAS) {
      const from = where();
      held.sort((x, y) => km(from, centreOfArea(y)) - km(from, centreOfArea(x)))
        .slice(0, held.length - MAX_AREAS).forEach((a) => { if (!want.includes(a)) { delete areaAt[a]; delete store[a]; } });
    }
    rebuild();
  });
}
function fetchAll(force = false): Promise<void> {
  if (!asking) {
    asking = (legacy ? fetchLegacy() : fetchAreas(force).catch(() => { legacy = true; return fetchLegacy(); }))
      .catch(() => {})
      .then(() => { venuesAt = Date.now(); if (!venues) { venues = []; pins = pins || {}; } asking = null; listeners.forEach((fn) => fn()); });
  }
  return asking;
}

// The map moved (a search, a tap, Near me): load the venues around there if they aren't here yet.
export function venuesAround(at: [number, number]): void {
  if (lookAt && km(lookAt, at) < 1) return;
  lookAt = at;
  if (asking) asking.then(() => fetchAll()); else fetchAll();
}

// Venues that aren't in the loaded areas but are needed by id (a catch-up's votes or crawl stops, a venue page).
let wanting: Promise<void> | null = null;
const gone = new Set<string>();   // asked for and not found: not asked again
export function needVenues(ids: (string | null | undefined)[]): void {
  if (legacy || wanting) return;
  const miss = ids.filter((id): id is string => !!id && !byId[id] && !extra[id] && !gone.has(id)).slice(0, 200);
  if (!miss.length || !venues) return;
  wanting = loadVenuesById(miss).then((list) => {
    list.forEach((v) => { extra[v.id] = v; });
    miss.forEach((id) => { if (!extra[id]) gone.add(id); });
    rebuild(); listeners.forEach((fn) => fn());
  }, () => {}).then(() => { wanting = null; });
}

// Fetch the venues again now (after a rating, say), as freshVenues does in docs/app.js.
export function refreshVenues(): Promise<void> { return fetchAll(true); }

export type Venues = { list: Venue[]; byId: Record<string, Venue>; pins: Record<string, [number, number]> | null };

// The venues, fetched when the Sesh tab opens and again if they are more than 5 minutes old.
// ids: venues this screen needs even if they're in another city (fetched one by one when missing).
export function useVenues(ids?: (string | null | undefined)[]): Venues {
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((n) => n + 1);
    listeners.add(fn);
    if (!venues || !pins || Date.now() - venuesAt > 5 * 60000) fetchAll();
    // Once the phone says where you are, load the venues around you (unless the map is looking somewhere else).
    findMe(false).then((at) => { if (at && !lookAt) fetchAll(); });
    return () => { listeners.delete(fn); };
  }, []);
  const want = ids ? ids.join(',') : '';
  useEffect(() => { if (want) needVenues(want.split(',')); }, [want, venuesAt]);
  return { list: venues || [], byId, pins };
}

/* ---------- where you are ---------- */
// This phone's position, kept in memory only while the app is open: never sent anywhere or saved. Asked for
// once when the Map tab opens (ask = true shows the permission question); other screens use it only if the
// phone already said yes, and fall back to the city centre.
let here: [number, number] | null = null;
let hereAt = 0;
let finding: Promise<[number, number] | null> | null = null;
const HERE_MS = 2 * 60000;   // a position older than this is asked for again
export function myPlace(): [number, number] | null { return here; }
// Where the phone last was, straight away: the position already in memory, else the phone's last known fix (no GPS
// wait). Only when the phone has already said yes to location. A fresh findMe() then corrects it.
export async function quickPlace(): Promise<[number, number] | null> {
  if (here) return here;
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (perm.status !== 'granted') return null;
    const last = await Location.getLastKnownPositionAsync({ maxAge: 30 * 60000 });
    return last ? [last.coords.latitude, last.coords.longitude] : null;
  } catch (e) {
    return null;
  }
}
export function findMe(ask: boolean, fresh?: boolean): Promise<[number, number] | null> {
  if (here && !fresh && Date.now() - hereAt < HERE_MS) return Promise.resolve(here);
  if (!finding) {
    finding = (async () => {
      try {
        const perm = ask ? await Location.requestForegroundPermissionsAsync() : await Location.getForegroundPermissionsAsync();
        if (perm.status !== 'granted') return null;
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        const at: [number, number] = [pos.coords.latitude, pos.coords.longitude];
        const moved = !here || km(here, at) > 0.05;
        here = at; hereAt = Date.now();
        if (moved) listeners.forEach((fn) => fn());
        return here;
      } catch (e) {
        return null;
      } finally {
        finding = null;
      }
    })();
  }
  return finding;
}

// Where you are, for any screen that wants a map or distances from you (the Map tab, a map on Home):
// re-renders when the position arrives or moves. ask = true shows the permission question if it hasn't been answered.
export function useMyPlace(ask: boolean): [number, number] | null {
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((n) => n + 1);
    listeners.add(fn);
    findMe(ask).then(fn);
    return () => { listeners.delete(fn); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return here;
}

/* ---------- distances ---------- */
// Distance between two [lat, lng] points along the earth's surface, in km.
export function km(a: [number, number], b: [number, number]): number {
  const r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
  const h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function fmtKm(d: number): string {
  return d < 1 ? Math.max(100, Math.round(d * 10) * 100) + ' m' : (d < 10 ? d.toFixed(1) : String(Math.round(d))) + ' km';
}
// Distances are from you when the phone has said where you are, otherwise from the city centre.
export function awayText(v: Venues, id: string): string {
  const at = v.pins && v.pins[id];
  return at ? fmtKm(km(here || MAP_CENTRE, at)) + (here ? ' away' : ' from the city centre') : '';
}
export function distanceAway(v: Venues, id: string): string {
  const at = v.pins && v.pins[id];
  return at ? fmtKm(km(here || MAP_CENTRE, at)) + ' away' : '';
}

/* ---------- opening hours (the venue's own local time) ---------- */
const hoursCache: Record<string, unknown> = {};
function localNow(zone: string): { dow: number; min: number } {
  let dow = 0, min = 0;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(new Date()).forEach((p) => {
        if (p.type === 'weekday') dow = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.value);
        if (p.type === 'hour') min += (Number(p.value) % 24) * 60;
        if (p.type === 'minute') min += Number(p.value);
      });
  } catch (e) { const d = new Date(); dow = (d.getDay() + 6) % 7; min = d.getHours() * 60 + d.getMinutes(); }
  return { dow: Math.max(0, dow), min };
}
// { open, soon, text } or null when the hours are unknown (openState in docs/app.js).
export function openState(ven: Venue): { open: boolean; soon?: boolean; text: string } | null {
  if (!ven.hours) return null;
  if (!(ven.hours in hoursCache)) hoursCache[ven.hours] = SeshHours.parse(ven.hours);
  const h = hoursCache[ven.hours];
  if (!h) return null;
  const t = localNow(zoneAt(typeof ven.lat === 'number' && typeof ven.lng === 'number' ? [ven.lat, ven.lng] : (pins && pins[ven.id]) || MAP_CENTRE));
  return SeshHours.status(h, t.dow, t.min);
}
export function hoursLine(ven: Venue): string {
  const st = openState(ven);
  return st ? st.text : (ven.closes || 'Hours unknown');
}

/* ---------- the vote ---------- */
export type Tally = { best: string | null; by: Record<string, { n: number; firstAt: number }> };
// Same rule as the database: most votes wins, and a tie goes to the venue that reached its votes first.
export function leaderOf(sesh: Sesh): Tally {
  const by: Tally['by'] = {};
  sesh.votes.forEach((v) => {
    const t = new Date(v.voted_at).getTime();
    if (!by[v.venue_id]) by[v.venue_id] = { n: 0, firstAt: t };
    by[v.venue_id].n += 1;
    if (t < by[v.venue_id].firstAt) by[v.venue_id].firstAt = t;
  });
  let best: string | null = null;
  Object.keys(by).forEach((id) => {
    if (!best || by[id].n > by[best].n || (by[id].n === by[best].n && by[id].firstAt < by[best].firstAt)) best = id;
  });
  return { best, by };
}
// The venues offered for a vote: anything already voted for, then the nearest few within the radius of you
// (or the city centre), so a
// sesh never shows hundreds of venues at once. Any other venue can be voted for from the map.
const VOTE_PICKS = 8;
export function votePicks(v: Venues, tally: Tally): Venue[] {
  const voted = v.list.filter((x) => tally.by[x.id]);
  const pins = v.pins;
  if (!pins) return voted.length ? voted : v.list.slice(0, VOTE_PICKS);
  const from = here || MAP_CENTRE;
  const near = v.list.filter((x) => pins[x.id] && !tally.by[x.id])
    .map((x) => ({ v: x, d: km(from, pins[x.id]) }))
    .filter((x) => x.d <= RADIUS_KM)
    .sort((a, b) => a.d - b.d)
    .slice(0, VOTE_PICKS).map((x) => x.v);
  return voted.concat(near);
}
