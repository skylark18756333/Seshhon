// The Map tab, native: a full-screen Google map of venues with a radar-style "How far" circle (Sarah's mix of the
// swipe-cards and radar designs, 2026-11-02, mock-up https://claude.ai/artifact/Luhz2ceLfXDUzdGNcemZxU).
//  - Up top: one slim row, search plus a Filters button that opens Around me / Middle, How far (1 to 25 km) and the kinds.
//  - On the map: venue bubbles (busy glow from api_buzz), the glowing green radius circle, the Sesh Map's numbered
//    stops. Double tap (or long press) anywhere to drop a pin there and search around it; the arrow goes back to you.
//  - Along the bottom: the venues inside the circle as cards you swipe sideways. Tap one to find it on the map and
//    open its card (photo, open now, price, walk, ratings, Add to a plan, Open venue).
//  - Middle (in a live sesh): Meet in the middle (migration 0037). Everyone who switches it on shares roughly where
//    they are for that sesh only, and the map shows only the venues that are fair for everyone, in gold.
//
// Location rules: nobody's location is shown to anyone. Your own position (Near me) or a dropped pin stays in this
// phone's memory and is never sent or saved. Middle sends your position rounded to about 500 m, only when you
// switch it on, and it is deleted when you switch it off, leave or the sesh ends.
//
// Speed: only the nearest/busiest 30 venues get a bubble, their names never change on zoom, and nothing on the map
// is redrawn by the 5-second refresh, so the screen stays responsive on Android.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Linking, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { loadBuzz, meetShare, meetStop, meetVenues, seshCrawl, type Buzz, type CrawlStop, type Meet, type Sesh as SeshT, type Venue } from './api';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AddToPlan from './AddToPlan';
import Icon from './Icon';
import { Tip } from './Tip';
import type { LatLng, MapMarker } from './mapShared';
import { venueGlyph, type Glyph } from './mapShared';
import NativeMap from './NativeMap';
import PLACES from './perthPlaces';
import { MAP_CENTRE, RADIUS_KM } from './config';
import { accentOf, markSeen, useListing, useOffers } from './listing';
import { Button, Toast, TopBar } from './Parts';
import { rpc, type ApiError } from './session';
import { useOnShow, useShownRef } from './Shown';
import { C, F, fade, first, themed } from './theme';
import type { Frendzy } from './useFrendzy';
import { findMe, quickPlace, fmtKm, hoursLine, km, myPlace, openState, refreshVenues, useVenues, type Venues } from './venues';

const CRAWL_MAX = 12;
const SEARCH_MAX = 30, SEARCH_LIST = 6;   // pins on the map for a search, rows under the search box
const NEAR_MAX = 30;                      // the most venue cards under the map (busiest and nearest first)
// Every venue in the circle is on the map: venues close together share one pin with how many are there (tap it to
// zoom in). About this many groups fit down the screen, and no more than PIN_MAX pins are drawn at once.
const GROUP_ROWS = 12, PIN_MAX = 60;
const PLACE_LIST = 3;                     // suburbs and towns under the search box
const NAMED = 8;                          // the first few bubbles always carry their name (no redraw of every marker on zoom)
const BUZZ_MS = 60000;                    // api_buzz is asked again after a minute
import { venuesAround } from './venues';   // loads the ~50 km areas around wherever the map is looking (all of Australia)
const MEET_MS = 15000;                    // Middle asks again this often while it is on show, so a mate's share shows up
const KMS = [1, 2, 3, 5, 10, 25];
// Show only the kinds of place picked (Sarah, 2026-12-17: pick more than one, show only what's picked, each with its own
// icon), and/or what's open now. Nothing picked shows everything but gyms and yoga, which only show when picked.
// Kinds come from the venue's own kind ("Pub", "Restaurant (Pizza)", "Activity (Climbing)" ...).
const FILTERS: [string, string, Glyph | 'clock'][] = [['', 'All', 'venues'], ['restaurant', 'Restaurants', 'fork'], ['cafe', 'Cafés', 'cafe'], ['bar', 'Bars', 'venues'], ['pub', 'Pubs', 'pub'],
  ['club', 'Nightclubs', 'events'], ['karaoke', 'Karaoke', 'mic'], ['cinema', 'Cinemas', 'film'], ['games', 'Games', 'dice'], ['activity', 'Activities', 'climb'],
  ['fit', 'Gyms & yoga', 'gym'], ['open', 'Open now', 'clock']];
const KINDS: Record<string, RegExp> = {
  restaurant: /restaurant|bistro|eatery|diner|food/i,
  cafe: /caf[eé]|coffee|bakery|brunch/i,
  bar: /\bbar\b|winery|distillery|brewery|cocktail|wine|lounge/i,
  pub: /\bpub\b|tavern|hotel|resort|beer garden|inn\b/i,
  club: /night ?club|\bclub\b|disco/i,
  karaoke: /karaoke/i,
  cinema: /cinema|movie/i,
  games: /games|bowling|escape|arcade|axe|darts|billiard|snooker|\bpool\b|golf|laser|timezone/i,
  activity: /^activity|climb|ice skat|karting|trampoline|theme park|water park|paintball/i,
  fit: /^gym|yoga|pilates|fitness/i
};
const RADAR = '#3DDC84', GOLD = '#FFC53D';
const noZoom = () => {};

// Kept while the app is open.
let savedRadius = RADIUS_KM;

/* ---------- helpers ---------- */
const fold = (t: unknown) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
// One letter added, missing, swapped or wrong ("waneroo" finds Wanneroo). Only for words of 4 letters or more.
function nearly(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const x = a.slice(i), y = b.slice(i);
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) || (x.length > 1 && x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}
// A search word found in a text: the start of one of its words, or one of its words spelled nearly the same.
function wordIn(w: string, text: string): boolean {
  if ((' ' + text).indexOf(' ' + w) >= 0) return true;
  return w.length >= 4 && text.split(' ').some((t) => nearly(w, t) || (t.length > w.length && nearly(w, t.slice(0, w.length))));
}
// Names end in their state ("Wanneroo, WA"); the state is left out when matching, so a typo still finds the suburb.
const placeName = (n: string) => n.replace(/, [A-Z]{2,3}$/, '');
const PLACE_KEYS = PLACES.map((p) => fold(placeName(p[0])));
const topPick = (v: Venue) => Number(v.ratings || 0) >= 3 && Number(v.average) >= 4.3;
function kindGlyph(v: Venue): MapMarker['glyph'] {
  return venueGlyph(v.kind);
}
// The edges of the radius circle, for zooming the map to it.
function circleCoords(c: LatLng, rKm: number): LatLng[] {
  const dLat = rKm / 111.2, dLng = rKm / (111.2 * Math.max(0.2, Math.cos(c[0] * Math.PI / 180)));
  return [[c[0] + dLat, c[1]], [c[0] - dLat, c[1]], [c[0], c[1] + dLng], [c[0], c[1] - dLng]];
}
const walkText = (d: number) => { const m = Math.round(d / 4.8 * 60); return m <= 30 ? Math.max(1, m) + ' min walk' : ''; };
const isLater = (s: SeshT) => !!(s.planned && s.starts_at && new Date(s.starts_at).getTime() > Date.now());

const NO_STOPS: CrawlStop[] = [];

type Hit = { ven: Venue; d: number | null };
type Geo = { centre: LatLng; mine: boolean; busy: boolean; chosen: boolean };
type Spot = { ven: Venue; at: LatLng; d: number | null; inside: boolean };

export default function MapTab({ f, onVenue, onOpenWeb, onWebMap }: {
  f: Frendzy; onVenue: (id: string) => void; onOpenWeb: (tab: string) => void; onWebMap: () => void;
}) {
  const me = f.state && f.state.me;
  const seshes = (f.state && f.state.seshes) || [];
  const v = useVenues();
  const pins = v.pins;
  const { height: screenH } = useWindowDimensions();
  const inset = useSafeAreaInsets();
  const [headH, setHeadH] = useState(64);
  const pad = useMemo(() => ({ top: headH + 96, bottom: TABS_H + inset.bottom + 96 }), [headH, inset.bottom]);

  const [geo, setGeo] = useState<Geo>(() => {
    const at = myPlace();
    return at ? { centre: at, mine: true, busy: false, chosen: true } : { centre: MAP_CENTRE, mine: false, busy: false, chosen: false };
  });
  const [radius, setRadius] = useState(savedRadius);
  const [picked, setPicked] = useState<string[]>([]);   // filter keys; 'open' can go with any of the kinds
  const filter = picked.join(',');                      // one string, for the effects below
  const pickFilter = (key: string) => setPicked((p) => !key ? [] : p.indexOf(key) >= 0 ? p.filter((k) => k !== key) : p.concat(key));
  const [query, setQuery] = useState('');
  const [pick, setPick] = useState<string | null>(null);
  // Where the map is looking (to group close venues to suit the zoom). Small moves don't count.
  const [view, setView] = useState<{ lat: number; lng: number; dLat: number; dLng: number } | null>(null);
  const onView = useCallback((r: { lat: number; lng: number; dLat: number; dLng: number }) => setView((o) => (
    o && Math.abs(Math.log2(o.dLat / r.dLat)) < 0.3 && Math.abs(o.lat - r.lat) < r.dLat * 0.2 && Math.abs(o.lng - r.lng) < r.dLng * 0.2 ? o : r
  )), []);
  const [mode, setMode] = useState<'me' | 'mid'>('me');
  const [panel, setPanel] = useState(false);   // the Filters panel under the slim row
  const [note, setNote] = useState('');
  const [fit, setFit] = useState<{ key: number; coords: LatLng[] }>({ key: 0, coords: [] });
  const [focus, setFocus] = useState<{ key: number; at: LatLng } | null>(null);
  const [buzz, setBuzz] = useState<Record<string, Buzz>>({});
  const [crawl, setCrawl] = useState<{ sesh: string | null; stops: CrawlStop[]; off: boolean }>({ sesh: null, stops: [], off: false });
  const deck = useRef<ScrollView>(null);
  useEffect(() => { venuesAround(geo.centre); }, [geo.centre]);   // a search or tap in another city loads its venues

  /* ---------- busy and trending venues: counts only, never who ---------- */
  const shownRef = useShownRef();
  const buzzAt = useRef(0);
  const buzzKey = useRef('');
  const askBuzz = useCallback(() => {
    buzzAt.current = Date.now();
    return loadBuzz().then((b) => {
      const k = JSON.stringify(b);
      if (k !== buzzKey.current) { buzzKey.current = k; setBuzz(b); }   // unchanged counts don't redraw the map
    }, () => {});
  }, []);
  useEffect(() => {
    askBuzz();
    const t = setInterval(() => { if (shownRef.current) askBuzz(); }, BUZZ_MS);
    return () => clearInterval(t);
  }, [askBuzz, shownRef]);
  useOnShow(() => { if (Date.now() - buzzAt.current > BUZZ_MS) askBuzz(); });

  /* ---------- your sesh: tonight's first, else a planned one (crawl stops work on both) ---------- */
  const targets = seshes.filter((s) => s.am_member).sort((a, b) => Number(isLater(a)) - Number(isLater(b)));
  const mine: SeshT | null = targets[0] || null;
  const live: SeshT | null = mine && !isLater(mine) ? mine : null;
  const mineId = mine ? mine.id : null;
  useEffect(() => {
    if (!mineId || crawl.off) { if (crawl.stops.length) setCrawl((c) => ({ ...c, sesh: null, stops: [] })); return; }
    let gone = false;
    const load = () => seshCrawl(mineId).then((l) => { if (!gone) setCrawl((c) => (JSON.stringify(c.stops) === JSON.stringify(l) && c.sesh === mineId ? c : { sesh: mineId, stops: l, off: false })); },
      (e: ApiError) => { if (!gone && e.missing) setCrawl({ sesh: null, stops: [], off: true }); });
    load();
    const stop = f.everyRead(() => { if (shownRef.current) load(); });
    return () => { gone = true; stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mineId, crawl.off, f.everyRead]);
  const stops = mine && crawl.sesh === mine.id ? crawl.stops : NO_STOPS;
  const stopOf = (id: string) => stops.filter((c) => c.venue_id === id)[0] || null;

  /* ---------- Middle: Meet in the middle for the live sesh ---------- */
  const [meet, setMeet] = useState<Meet | null>(null);
  const [meetOff, setMeetOff] = useState(false);
  const [meetBusy, setMeetBusy] = useState(false);
  const liveId = live ? live.id : null;
  const meetKey = useRef('');
  useEffect(() => {
    if (mode !== 'mid' || !liveId || meetOff) return;
    let gone = false;
    const ask = () => meetVenues(liveId).then((m) => {
      const k = JSON.stringify(m);
      if (!gone && k !== meetKey.current) { meetKey.current = k; setMeet(m); }
    }, (e: ApiError) => { if (!gone && e && e.missing) setMeetOff(true); });
    ask();
    const t = setInterval(() => { if (shownRef.current) ask(); }, MEET_MS);
    return () => { gone = true; clearInterval(t); };
  }, [mode, liveId, meetOff, shownRef]);
  // A venue someone can't find goes to Admin > Feedback (just the name they typed, never where they are).
  const tellMissing = (name: string) => {
    rpc('send_feedback', { p_kind: 'other', p_body: 'Missing venue: ' + name.slice(0, 120), p_platform: Platform.OS })
      .then(() => setNote('Thanks! We\'ll look for ' + name + ' and add it.'), (e: ApiError) => setNote((e && e.message) || 'Could not send that. Try again.'));
  };
  const meetFailed = (e: ApiError) => { if (e && e.missing) setMeetOff(true); else setNote((e && e.message) || 'Something went wrong. Try again.'); };
  const shareMeet = async (on: boolean) => {
    if (!liveId) return;
    setMeetBusy(true); setNote('');
    if (on) {
      const at = await findMe(true, true);
      if (!at) { setMeetBusy(false); setNote('Could not get your location, so nothing was shared.'); return; }
      await meetShare(liveId, at).then(setMeet, meetFailed);
    } else {
      await meetStop(liveId).then(setMeet, meetFailed);
    }
    setMeetBusy(false);
  };
  const midIds = useMemo(() => (mode === 'mid' && meet ? meet.venues.filter((id) => v.byId[id]) : []), [mode, meet, v.byId]);

  /* ---------- which venues ---------- */
  const busyOf = (x: Venue) => (buzz[x.id] && buzz[x.id].busy) || 0;
  const trending = (x: Venue) => !!(buzz[x.id] && buzz[x.id].trending);
  const tagOf = (x: Venue) => busyOf(x) ? 'Busy tonight' : trending(x) ? 'Trending this week' : topPick(x) ? 'Top pick' : '';
  const filterOk = (x: Venue) => {
    const kinds = picked.filter((k) => KINDS[k]), k = x.kind || '';
    if (kinds.length ? !kinds.some((f) => KINDS[f].test(k)) : !query && KINDS.fit.test(k)) return false;   // a search still finds a gym by name
    if (picked.indexOf('open') < 0) return true;
    const st = openState(x); return !!(st && st.open);
  };
  const kindsPicked = picked.filter((k) => KINDS[k]);
  const filterName = kindsPicked.length === 1 ? (FILTERS.filter((x) => x[0] === kindsPicked[0])[0] || ['', ''])[1] + (picked.length > 1 ? ' open now' : '')
    : kindsPicked.length ? 'picked places' + (picked.length > kindsPicked.length ? ' open now' : '') : picked.length ? 'open now' : '';
  const filterGlyph: string | null = kindsPicked.length === 1 ? (FILTERS.filter((x) => x[0] === kindsPicked[0])[0] || [])[2] || null : null;

  // A search finds venues by name or kind anywhere, whatever the radius; a filter with no spot chosen does the same.
  const words = fold(query).split(' ').filter(Boolean);
  let hits: Hit[] | null = null;
  if (mode === 'me' && words.length) {
    const q = fold(query);
    hits = v.list.filter((x) => { const t = fold(x.name + ' ' + (x.kind || '')); return words.every((w) => wordIn(w, t)) && filterOk(x); })
      .map((x) => ({ ven: x, d: pins && pins[x.id] && geo.chosen ? km(geo.centre, pins[x.id]) : null }));
    hits.sort((a, b) => {
      const sa = fold(a.ven.name).indexOf(q) === 0 ? 0 : 1, sb = fold(b.ven.name).indexOf(q) === 0 ? 0 : 1;
      if (sa !== sb) return sa - sb;
      if (a.d !== null && b.d !== null) return a.d - b.d;
      return a.ven.name.localeCompare(b.ven.name);
    });
  } else if (mode === 'me' && filter && !geo.chosen) {
    hits = v.list.filter(filterOk).map((x) => ({ ven: x, d: null }))
      .sort((a, b) => busyOf(b.ven) - busyOf(a.ven) || (b.ven.ratings || 0) - (a.ven.ratings || 0) || a.ven.name.localeCompare(b.ven.name));
  }

  // Suburbs and towns matching the search ("waneroo" finds Wanneroo): tap one to look around there.
  const qFold = fold(query);
  const places = mode === 'me' && qFold.length >= 3
    ? PLACES.filter((p, i) => PLACE_KEYS[i].indexOf(qFold) === 0 || (qFold.length >= 4 && (nearly(qFold, PLACE_KEYS[i]) || nearly(qFold, PLACE_KEYS[i].slice(0, qFold.length)))))
      .sort((a, b) => (fold(placeName(a[0])) === qFold ? 0 : 1) - (fold(placeName(b[0])) === qFold ? 0 : 1) || a[0].length - b[0].length).slice(0, PLACE_LIST)
    : [];
  const goPlace = (p: [string, number, number]) => {
    const at: LatLng = [p[1], p[2]];
    setMode('me'); setPick(null); setQuery(''); setNote('');
    choose(at, false); refit(circleCoords(at, radiusNow.current));
  };

  // Declared before the memos below that fill them (a ref used before its line is undefined in the phone build).
  const groupsRef = useRef<Record<string, { at: LatLng[]; ids: string[] }>>({});
  const nearAll = useRef<Spot[]>([]);   // every venue in the circle, nearest and busiest first (set just below)
  // What is on the map (and in the cards): the search hits, the Middle venues, or the venues inside the circle.
  const shown: Spot[] = useMemo(() => {
    if (!pins) return [];
    const from = geo.chosen ? geo.centre : null;
    const spot = (x: Venue, inside: boolean): Spot | null => { const at = pins[x.id]; return at ? { ven: x, at, d: from ? km(from, at) : null, inside } : null; };
    if (mode === 'mid') {
      const out: Spot[] = [];
      midIds.forEach((id) => { const s = spot(v.byId[id], true); if (s) out.push(s); });
      if (pick && midIds.indexOf(pick) < 0 && v.byId[pick]) { const s = spot(v.byId[pick], false); if (s) out.push(s); }
      return out;
    }
    if (hits) {
      const out: Spot[] = [];
      hits.slice(0, SEARCH_MAX).forEach((h) => { const s = spot(h.ven, true); if (s) out.push(s); });
      if (pick && !out.some((s) => s.ven.id === pick) && v.byId[pick]) { const s = spot(v.byId[pick], true); if (s) out.push(s); }
      return out;
    }
    const out: Spot[] = [];
    const near: Spot[] = [];
    v.list.forEach((x) => {
      const at = pins[x.id];
      if (!at) return;
      const d = from ? km(from, at) : null;
      const inside = d !== null && d <= radius;
      if (pick === x.id) out.push({ ven: x, at, d, inside });
      else if (inside && filterOk(x)) near.push({ ven: x, at, d, inside });
    });
    // A crowded circle shows the busiest and nearest.
    near.sort((a, b) => busyOf(b.ven) - busyOf(a.ven) || (tagOf(b.ven) ? 1 : 0) - (tagOf(a.ven) ? 1 : 0) || (a.d as number) - (b.d as number));
    nearAll.current = near;
    return out.concat(near.slice(0, NEAR_MAX));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.list, pins, geo, radius, filter, query, pick, buzz, mode, midIds]);

  // Around a spot, every venue in the circle is on the map. Venues in the same square of a grid that suits the zoom
  // share one group pin with how many are there; a square with one venue shows that venue's own pin.
  const grouped: MapMarker[] | null = useMemo(() => {
    if (hits || mode !== 'me' || !pins || !geo.chosen) return null;
    const dLat = view ? view.dLat : radius * 2.6 / 111.2;
    const cell = Math.pow(2, Math.round(Math.log2(dLat / GROUP_ROWS)));
    const cellLng = cell / Math.max(0.2, Math.cos(geo.centre[0] * Math.PI / 180));
    const cells = new Map<string, Spot[]>();
    nearAll.current.forEach((x) => {
      const k = Math.floor(x.at[0] / cell) + ':' + Math.floor(x.at[1] / cellLng);
      const l = cells.get(k);
      if (l) l.push(x); else cells.set(k, [x]);
    });
    const seen = (at: LatLng) => !view || (Math.abs(at[0] - view.lat) < view.dLat * 0.6 && Math.abs(at[1] - view.lng) < view.dLng * 0.6);
    const list = Array.from(cells.entries()).map(([k, l]) => {
      const lat = l.reduce((n, x) => n + x.at[0], 0) / l.length, lng = l.reduce((n, x) => n + x.at[1], 0) / l.length;
      return { k, l, at: [lat, lng] as LatLng };
    });
    // On screen first, then the biggest groups (and the busiest venues), if there are ever more than fit.
    list.sort((a, b) => Number(seen(b.at)) - Number(seen(a.at)) || b.l.length - a.l.length || busyOf(b.l[0].ven) - busyOf(a.l[0].ven));
    const groups: Record<string, { at: LatLng[]; ids: string[] }> = {};
    const out: MapMarker[] = list.slice(0, PIN_MAX).map(({ k, l, at }, i) => {
      if (l.length === 1) {
        const ven = l[0].ven, st = openState(ven), c = stopOf(ven.id);
        return { id: ven.id, at: l[0].at, name: ven.name, kind: 'near', glyph: kindGlyph(ven), tag: tagOf(ven), busy: busyOf(ven), open: st ? st.open : null,
          names: i < NAMED, stop: c ? { n: c.position, done: c.done } : null };
      }
      const id = 'group:' + k;
      groups[id] = { at: l.map((x) => x.at), ids: l.map((x) => x.ven.id) };
      return { id, at, name: l.length + ' venues', kind: 'near', glyph: 'venues', tag: '', busy: Math.max(...l.map((x) => busyOf(x.ven))) ? 1 : 0, open: null, names: false, stop: null, count: l.length, group: groups[id].at };
    });
    groupsRef.current = groups;
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, view, buzz, stops]);

  // Stops are always on the map, drawn as numbered circles.
  const minute = Math.floor(Date.now() / 60000);
  const markers: MapMarker[] = useMemo(() => {
    const list: MapMarker[] = (grouped ? shown.filter((x) => x.ven.id === pick) : shown).map(({ ven, at, inside }, i) => {
      const c = stopOf(ven.id), st = openState(ven);
      const kind: MapMarker['kind'] = pick === ven.id ? 'goal' : mode === 'mid' ? 'mid' : inside ? 'near' : 'far';
      return {
        id: ven.id, at, name: ven.name, kind, glyph: kindGlyph(ven),
        tag: mode === 'mid' ? (i === 0 ? 'Fairest' : '') : tagOf(ven), busy: mode === 'mid' ? 0 : busyOf(ven), open: st ? st.open : null,
        names: mode === 'mid' || i < NAMED, stop: c ? { n: c.position, done: c.done } : null
      };
    });
    if (grouped) list.push(...grouped);
    const have: Record<string, boolean> = {};
    list.forEach((m) => { have[m.id] = true; });
    stops.forEach((c) => {
      const at = pins && pins[c.venue_id], ven = v.byId[c.venue_id];
      if (at && ven && !have[c.venue_id]) list.push({ id: ven.id, at, name: ven.name, kind: pick === ven.id ? 'goal' : 'near', glyph: kindGlyph(ven), tag: '', busy: 0, open: null, names: true, stop: { n: c.position, done: c.done } });
    });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, grouped, stops, pick, buzz, pins, v.byId, minute, mode]);
  const route: LatLng[] = useMemo(() => stops.map((c) => pins && pins[c.venue_id]).filter((x): x is [number, number] => !!x), [stops, pins]);
  // A group pin zooms in on its venues; a venue pin opens its card.
  const onPickPin = useCallback((id: string) => {
    const g = groupsRef.current[id];
    if (g) {
      const lats = g.at.map((a) => a[0]), lngs = g.at.map((a) => a[1]);
      // Venues in one building (a shopping centre) never spread out however far you zoom: open the first one's card.
      if (Math.max(...lats) - Math.min(...lats) < 0.0004 && Math.max(...lngs) - Math.min(...lngs) < 0.0004) { setPick(g.ids[0]); return; }
      setPick(null); setFit((o) => ({ key: o.key + 1, coords: g.at })); return;
    }
    setPick(id);
  }, []);
  const pickVen = pick ? v.byId[pick] : null;

  /* ---------- moving the map ---------- */
  const refit = (coords: LatLng[]) => setFit((o) => ({ key: o.key + 1, coords }));
  const choose = useCallback((at: LatLng, isMine: boolean) => setGeo({ centre: at, mine: isMine, busy: false, chosen: true }), []);
  const modeNow = useRef(mode); modeNow.current = mode;
  const onMapTap = useCallback(() => setPick(null), []);
  const onMapPress = useCallback((at: LatLng) => {
    if (modeNow.current === 'mid') { setPick(null); return; }
    choose(at, false); setPick(null); setNote('');
  }, [choose]);

  const radiusNow = useRef(radius); radiusNow.current = radius;
  // Quick and seamless: the map jumps straight to where the phone last was (no waiting for GPS), then a fresh fix
  // nudges it only if you've moved. Kept in memory only, never sent anywhere.
  const locating = useRef(false);
  const locate = async (quiet?: boolean) => {
    if (locating.current) return;
    locating.current = true;
    setMode('me'); setPick(null); setNote('');
    try {
      const quick = await quickPlace();
      if (quick) { choose(quick, true); refit(circleCoords(quick, radiusNow.current)); }
      else setGeo((g) => ({ ...g, busy: true }));
      const at = await findMe(true, !quiet);
      if (at) {
        if (!quick || km(quick, at) > 0.05) { choose(at, true); refit(circleCoords(at, radiusNow.current)); }
        if (!quiet) setNote('Your location stays on this phone and is never saved or shown to friends.');
      } else if (!quick) {
        setGeo((g) => ({ ...g, busy: false }));
        if (!quiet) setNote('Could not get your location. Double tap the map to pick a spot instead.');
      }
    } finally {
      locating.current = false;
    }
  };
  // The map starts on where you are, showing the venues within the radius.
  useEffect(() => {
    if (geo.chosen) { refit(circleCoords(geo.centre, radiusNow.current)); return; }
    locate(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const setKm = (n: number) => { savedRadius = n; setRadius(n); setPick(null); if (geo.chosen) refit(circleCoords(geo.centre, n)); };
  const setKmRef = useRef(setKm); setKmRef.current = setKm;
  const onRadius = useCallback((n: number) => setKmRef.current(n), []);   // the circle's edge dragged (kept steady for the memoised map)

  // After a filter with no spot chosen, zoom to what it found.
  const lastFit = useRef('');
  useEffect(() => {
    if (!hits || geo.chosen || !pins) { lastFit.current = ''; return; }
    const ids = hits.slice(0, SEARCH_MAX).map((h) => h.ven.id).join(',');
    if (ids === lastFit.current) return;
    lastFit.current = ids;
    const coords = hits.slice(0, SEARCH_MAX).map((h) => pins[h.ven.id]).filter(Boolean) as LatLng[];
    if (coords.length && filter) refit(coords);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, geo.chosen, pins, buzz]);
  // Middle: zoom to the venues in the middle when they arrive or change.
  const midFit = useRef('');
  useEffect(() => {
    if (mode !== 'mid' || !pins) { midFit.current = ''; return; }
    const k = midIds.join(',');
    if (!k || k === midFit.current) return;
    midFit.current = k;
    refit(midIds.map((id) => pins[id]).filter(Boolean) as LatLng[]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, midIds, pins]);

  const showOnMap = (id: string) => {
    setPick(id);
    setQuery('');
    const at = pins && pins[id];
    if (at) setFocus((o) => ({ key: (o ? o.key : 0) + 1, at }));
  };
  // Back to the first card whenever what the cards show changes.
  useEffect(() => { if (deck.current) deck.current.scrollTo({ x: 0, animated: false }); }, [radius, filter, mode, geo]);

  const crawlRun = (fn: string, venue: string, okMsg?: string) => {
    if (!mine) return;
    const id = mine.id;
    f.act(fn, { p_sesh: id, p_venue: venue }, okMsg).then((l) => { if (Array.isArray(l)) setCrawl({ sesh: id, stops: l, off: false }); });
  };
  const rate = (ven: Venue, stars: number) => {
    f.act('rate_venue', { p_venue: ven.id, p_stars: stars, p_tags: ven.my_tags || [] }, 'Thanks, rating saved.').then(() => refreshVenues());
  };
  const vote = (id: string) => { if (live) f.act('cast_vote', { p_sesh: live.id, p_venue: id }, 'Your vote is in.'); };
  const myVote = live ? ((live.votes || []).filter((x) => x.user_id === me?.id)[0] || { venue_id: null }).venue_id : null;

  if (!me) return null;
  const count = !pins || !geo.chosen ? 0 : v.list.reduce((n, x) => (pins[x.id] && km(geo.centre, pins[x.id]) <= radius && filterOk(x) ? n + 1 : n), 0);
  const cards = shown.filter((x) => x.inside || mode === 'mid');
  const from = geo.mine ? 'you' : 'the pin';

  return (
    <View style={styles.fill}>
      <View style={styles.mapBox}>
        <NativeMap
          centre={geo.centre} radiusKm={radius} chosen={geo.chosen && mode === 'me'} mine={geo.mine} meName={me.name} mePhoto={me && f.photos ? f.photos[me.id] : undefined}
          markers={markers} route={route} fit={fit} focus={focus} onPick={onPickPin}
          onMapPress={onMapPress} onMapTap={onMapTap} onZoom={noZoom} onView={onView} onRadius={onRadius} radar
          tint={me ? C[me.colour] : undefined}
          pad={pad}
        />

        {/* The map runs from the very top to the very bottom; the top bar floats over a soft fade so it stays readable. */}
        <View style={styles.head} pointerEvents="box-none" onLayout={(e) => setHeadH(e.nativeEvent.layout.height)}>
          <LinearGradient colors={[fade(C.bg, 0.92), fade(C.bg, 0.55), fade(C.bg, 0)]} style={StyleSheet.absoluteFill} pointerEvents="none" />
          <View style={{ paddingTop: inset.top }}><TopBar f={f} onOpenWeb={onOpenWeb} /></View>
        </View>

        {/* up top: one slim row, search plus a Filters button. The button opens Around me / Middle, How far and the kinds. */}
        <View style={[styles.float, { top: headH - 6 }]} pointerEvents="box-none">
          <View style={styles.slim}>
            {mode === 'me' ? (
              <View style={styles.search}>
                <Icon name="search" size={15} colour={C.muted} />
                <TextInput
                  style={styles.input} value={query} onChangeText={(t) => { setQuery(t); if (t) setPanel(false); }} placeholder="Search venues" placeholderTextColor={C.muted}
                  autoCorrect={false} autoCapitalize="none" returnKeyType="search" accessibilityLabel="Search venues" testID="venue-search"
                />
                {query ? (
                  <Pressable onPress={() => setQuery('')} accessibilityRole="button" accessibilityLabel="Clear search" style={styles.clear}>
                    <Icon name="close" size={14} colour={C.muted} />
                  </Pressable>
                ) : null}
              </View>
            ) : (
              <Pressable onPress={() => setPanel(true)} style={[styles.search, styles.midTag]} accessibilityRole="button" accessibilityLabel="Showing the middle for everyone. Change">
                <View style={styles.midDot} />
                <Text style={styles.midText} numberOfLines={1}>Middle of the group</Text>
              </Pressable>
            )}
            <Pressable onPress={() => setPanel((o) => !o)} testID="map-filters" accessibilityRole="button" accessibilityLabel={'Filters, ' + radius + ' km' + (filter ? ', ' + filterName : '')}
              accessibilityState={{ expanded: panel }} style={[styles.fbtn, panel && styles.fbtnOn]}>
              <Icon name={filterGlyph || 'sliders'} size={15} colour={panel ? C.accentInk : C.fg} />
              <Text style={[styles.fbtnText, panel && { color: C.accentInk }]}>{mode === 'mid' ? 'Middle' : radius + ' km'}</Text>
              {picked.length ? <View style={styles.badge}><Text style={styles.badgeText}>{picked.length}</Text></View> : null}
            </Pressable>
          </View>

          {panel ? (
            <View style={styles.pill} testID="map-filter-panel">
              <Text style={styles.label}>Show</Text>
              <View style={styles.seg} accessibilityRole="radiogroup" accessibilityLabel="Show">
                {([['me', 'Around me'], ['mid', 'Middle of the group']] as const).map(([k, name]) => (
                  <Tip key={k} id="map-mode" onPress={() => { setMode(k); setPick(null); setNote(''); if (k === 'mid') setQuery(''); }}>{(press) => (
                  <Pressable onPress={press} testID={'map-mode-' + k} accessibilityRole="button" accessibilityLabel={name}
                    accessibilityState={{ selected: mode === k }} style={[styles.segBtn, mode === k && (k === 'mid' ? styles.segMid : styles.segOn)]}>
                    <Text style={[styles.segText, mode === k && (k === 'mid' ? styles.segMidText : styles.segOnText)]}>{name}</Text>
                  </Pressable>
                  )}</Tip>
                ))}
              </View>
              {mode === 'me' ? (
                <>
                  <Text style={styles.label}>How far</Text>
                  <View style={styles.steps} accessibilityRole="radiogroup" accessibilityLabel="How far" testID="radius">
                    {KMS.map((n) => (
                      <Tip key={n} id="map-km" onPress={() => setKm(n)}>{(press) => (
                      <Pressable onPress={press} testID={'radius-' + n} accessibilityRole="button" accessibilityLabel={n + ' km'}
                        accessibilityState={{ selected: radius === n }} style={[styles.step, radius === n && styles.kmOn]}>
                        <Text style={[styles.chipText, radius === n && styles.kmOnText]}>{n}{n === radius || n === 25 ? ' km' : ''}</Text>
                      </Pressable>
                      )}</Tip>
                    ))}
                  </View>
                  <Text style={styles.label}>Type</Text>
                  <View style={styles.wrap} accessibilityLabel="Show only">
                    {FILTERS.map(([key, name, glyph]) => { const on = key ? picked.indexOf(key) >= 0 : !picked.length; return (
                      <Tip key={key || 'near'} id="map-filter" onPress={() => pickFilter(key)}>{(press) => (
                      <Pressable onPress={press} testID={'chip-' + (key || 'near')} accessibilityRole="checkbox" accessibilityLabel={name}
                        accessibilityState={{ checked: on }} style={[styles.chip, styles.chipRow, on && styles.chipOn]}>
                        <Icon name={glyph} size={13} colour={on ? C.accentInk : C.fg} />
                        <Text style={[styles.chipText, on && styles.chipTextOn]}>{name}</Text>
                      </Pressable>
                      )}</Tip>
                    ); })}
                  </View>
                </>
              ) : null}
              {mode === 'mid' && live && !meetOff ? (
                <View style={styles.row} testID="map-meet">
                  <Text style={[styles.small, styles.grow]} testID="map-meet-count">
                    <Text style={styles.strong}>{meet ? meet.shared : 0} of {live.members.length}</Text> sharing their rough area
                  </Text>
                  <Switch
                    value={!!(meet && meet.mine)} disabled={meetBusy || !meet} onValueChange={shareMeet} testID="map-meet-switch"
                    accessibilityLabel="Share my rough area for this catch-up" trackColor={{ false: C.trackLine, true: C.on }} thumbColor="#ffffff"
                  />
                </View>
              ) : mode === 'mid' ? (
                <Text style={styles.small}>{live ? (meetOff ? 'Middle is not set up yet.' : '') : 'Start or join a catch-up to find the middle for everyone.'}</Text>
              ) : null}
              <Button small label={mode === 'mid' ? 'Done' : geo.chosen ? 'Show ' + count + ' venue' + (count === 1 ? '' : 's') : 'Done'} testID="map-filters-done" onPress={() => setPanel(false)} />
            </View>
          ) : null}

          {(!!hits || places.length > 0) && !!query ? (
            <ScrollView style={[styles.results, { maxHeight: Math.round(screenH * 0.32) }]} contentContainerStyle={styles.resultsBody} nestedScrollEnabled keyboardShouldPersistTaps="handled" testID="search-results">
              {places.map((p) => (
                <View key={p[0]} style={styles.card}>
                  <View style={styles.row}>
                    <Icon name="map" size={16} colour={C.fg} />
                    <View style={styles.grow}>
                      <Text style={styles.title}>{p[0]}</Text>
                      <Text style={styles.small}>Suburb · show the venues around here</Text>
                    </View>
                    <Button small ghost label="Go" testID={'place-' + p[0]} onPress={() => goPlace(p)} />
                  </View>
                </View>
              ))}
              {hits ? <Text style={styles.small}>
                {hits.length ? <Text style={styles.strong}>{hits.length} venue{hits.length === 1 ? '' : 's'}</Text> : 'No venues '}{hits.length ? ' match' + (hits.length === 1 ? 'es' : '') : 'match '}
                <Text style={styles.strong}> {query.trim()}</Text>
                {hits.length > SEARCH_LIST ? '. Type more to narrow it down.' : ''}
              </Text> : null}
              {(hits || []).slice(0, SEARCH_LIST).map((h) => <VenueRow key={h.ven.id} h={h} v={v} onShow={showOnMap} onOpen={onVenue} />)}
              {hits && !hits.length && query.trim().length >= 3 ? (
                <Pressable onPress={() => tellMissing(query.trim())} accessibilityRole="button" testID="venue-missing" style={styles.card}>
                  <Text style={styles.small}>Know a place we're missing? <Text style={styles.strong}>Tell us about "{query.trim()}"</Text> and we'll add it.</Text>
                </Pressable>
              ) : null}
            </ScrollView>
          ) : null}
        </View>

        {pickVen ? null : <Pressable onPress={() => locate()} testID="map-near-me" accessibilityRole="button" accessibilityLabel={geo.busy ? 'Finding you' : 'Near me'}
          accessibilityState={{ selected: geo.mine && mode === 'me', disabled: geo.busy }} style={[styles.fab, { bottom: TABS_H + inset.bottom + 150 }, geo.mine && mode === 'me' && styles.fabOn]}>
          <Icon name="arrow" size={18} colour={geo.mine && mode === 'me' ? C.accentInk : C.fg} />
        </Pressable>}

        {/* along the bottom: the picked venue, or the venues as swipe cards */}
        <View style={[styles.bottom, { bottom: TABS_H + inset.bottom }]} pointerEvents="box-none">
          {pickVen ? (
            <PickCard
              ven={pickVen} v={v} geo={geo} stop={stopOf(pickVen.id)} crawlOff={crawl.off}
              onClose={() => setPick(null)} onOpen={() => onVenue(pickVen.id)} onRate={(n) => rate(pickVen, n)}
              targets={targets} f={f} onStop={() => onOpenWeb('sesh')}
              onAddTo={(id) => {
                if (mine && id === mine.id) { crawlRun('crawl_add', pickVen.id, 'Added to your plan.'); return; }
                f.act('crawl_add', { p_sesh: id, p_venue: pickVen.id }, 'Added to your plan.');
              }}
            />
          ) : (
            <>
              <View style={styles.countRow} pointerEvents="box-none">
                {mode === 'mid' ? (
                  <Text style={styles.countTag}>{live ? (meetOff ? 'Middle is not set up yet' : midIds.length ? 'In the middle for everyone' : 'Waiting for mates') : 'Middle'}</Text>
                ) : geo.chosen && !hits ? (
                  <Text style={styles.countTag} testID="venue-count">
                    {count} {kindsPicked.length === 1 ? filterName.toLowerCase() : 'venue' + (count === 1 ? '' : 's') + (filterName && kindsPicked.length !== 1 ? ' ' + (kindsPicked.length ? 'picked' : 'open now') : '')} within <Text testID="radius-label">{radius} km</Text> of {from}
                  </Text>
                ) : hits && !query ? (
                  <Text style={styles.countTag}>{hits.length} {filterName.toLowerCase()}</Text>
                ) : !geo.chosen ? (
                  <Text style={styles.countTag}>{geo.busy ? 'Finding you...' : 'Double tap the map to pick a spot'}</Text>
                ) : null}
              </View>
              {note ? <Text style={[styles.countTag, styles.noteTag]} testID="map-note">{note}</Text> : null}
              {mode === 'mid' && !live ? (
                <View style={styles.card}><Text style={styles.small}>Start or join a catch-up, then come back here to find the venues halfway between you and your mates. Nobody sees where anyone is.</Text></View>
              ) : mode === 'mid' && live && !meetOff && !midIds.length ? (
                <View style={styles.card} testID="map-meet-waiting">
                  <Text style={styles.small}>{meet && meet.mine ? 'Once a mate switches it on too, the venues between you light up gold.' : 'Switch it on above to share your rough area (to about 500 m) for this catch-up only. Nobody sees it, only the venues it finds, and it is deleted when you switch off or the catch-up ends.'}</Text>
                </View>
              ) : (
                <ScrollView ref={deck} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.deck} snapToInterval={CARD_W + 8} decelerationRate="fast" testID="venue-cards">
                  {cards.map((x, i) => (
                    <VenueCard key={x.ven.id} s={x} mid={mode === 'mid'} first={i === 0} pinFrom={!geo.mine}
                      voted={myVote === x.ven.id} canVote={!!live && !live.locked_venue} onShow={showOnMap} onVote={vote} />
                  ))}
                </ScrollView>
              )}
            </>
          )}
        </View>
      </View>
      <Toast text={f.toast} />
    </View>
  );
}

/* ---------- pieces ---------- */
const CARD_W = 228;
const TABS_H = 112;   // the floating thumb dock (its status orb rises above the bar) (App.tsx) sits over the bottom of the map
// One venue in the cards along the bottom.
function VenueCard({ s, mid, first, pinFrom, voted, canVote, onShow, onVote }: {
  s: Spot; mid: boolean; first: boolean; pinFrom: boolean; voted: boolean; canVote: boolean; onShow: (id: string) => void; onVote: (id: string) => void;
}) {
  const ven = s.ven, st = openState(ven);
  const tag = mid ? (first ? 'Fairest' : '') : '';
  return (
    <Pressable onPress={() => onShow(ven.id)} testID={'card-' + ven.id} accessibilityRole="button" accessibilityLabel={ven.name} style={styles.vcard}>
      <View style={[styles.vic, mid && { borderColor: GOLD }]}>
        <Icon name={kindGlyph(ven)} size={16} colour={C.fg} />
        {st ? <View style={[styles.vdot, { backgroundColor: st.open ? C.on : C.off }]} /> : null}
      </View>
      <View style={styles.grow}>
        <Text style={styles.vname} numberOfLines={1}>{ven.name}{tag ? '  ' : ''}{tag ? <Text style={styles.gold}>{tag}</Text> : null}</Text>
        <Text style={styles.vmeta} numberOfLines={1}>{[ven.kind, hoursLine(ven), ven.ratings ? Number(ven.average).toFixed(1) + '★' : ''].filter(Boolean).join(' · ')}</Text>
      </View>
      {mid ? (
        canVote ? <Pressable onPress={() => onVote(ven.id)} testID={'card-vote-' + ven.id} accessibilityRole="button" accessibilityLabel={'Vote for ' + ven.name}
          accessibilityState={{ selected: voted }} style={[styles.vote, voted && styles.voteOn]}>
          <Text style={[styles.voteText, voted && styles.voteOnText]}>{voted ? 'Voted' : 'Vote'}</Text>
        </Pressable> : null
      ) : s.d !== null ? (
        <View>
          <Text style={styles.vkm}>{fmtKm(s.d)}</Text>
          <Text style={styles.vsub}>{pinFrom ? 'from pin' : walkText(s.d)}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

// A venue under the search box.
function VenueRow({ h, v, onShow, onOpen }: { h: Hit; v: Venues; onShow: (id: string) => void; onOpen: (id: string) => void }) {
  const ven = h.ven, onPin = !!(v.pins && v.pins[ven.id]);
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <View style={styles.grow}>
          <Text style={styles.title}>{ven.name}</Text>
          <Text style={styles.small}>{[ven.kind, hoursLine(ven)].filter(Boolean).join(', ')}</Text>
          <Text style={styles.small}>
            {h.d !== null ? <Text style={styles.strong}>{fmtKm(h.d)} </Text> : null}{h.d !== null ? 'away, ' : ''}
            {ven.ratings ? <Text><Text style={styles.strong}>{Number(ven.average).toFixed(1)}</Text> from {ven.ratings} rating{ven.ratings === 1 ? '' : 's'}</Text> : 'no ratings yet'}
          </Text>
        </View>
        <Button small ghost label={onPin ? 'Show' : 'Open'} testID={'show-' + ven.id} onPress={() => (onPin ? onShow(ven.id) : onOpen(ven.id))} />
      </View>
    </View>
  );
}

// The venue picked on the map, along the bottom: a sheet in the app's look with the facts up front (Sarah 2026-11-30):
// the venue's own cover photo, open now or closed, price, walking time and rating, a quick star rating, then one main button,
// "Add to a plan" (any of your plans or a new draft), with Open venue under it.
const PRICE = ['Free', '$', '$$', '$$$', '$$$$'];
function PickCard({ f, ven, v, geo, targets, stop, crawlOff, onClose, onOpen, onRate, onAddTo, onStop }: {
  f: Frendzy; ven: Venue; v: Venues; geo: Geo; targets: SeshT[]; stop: CrawlStop | null; crawlOff: boolean;
  onClose: () => void; onOpen: () => void; onRate: (n: number) => void; onAddTo: (seshId: string) => void; onStop: () => void;
}) {
  const at = v.pins && v.pins[ven.id];
  const [adding, setAdding] = useState(false);
  const [photoOk, setPhotoOk] = useState(true);
  useEffect(() => { setAdding(false); setPhotoOk(true); }, [ven.id]);
  const d = geo.chosen && at ? km(geo.centre, at) : null;
  const walk = d !== null && geo.mine ? walkText(d) : '';
  const st = openState(ven);
  const open = st;
  const L = useListing(ven.listed ? ven.id : null);
  const offers = useOffers(ven.offers ? ven.id : null);
  useEffect(() => { if (ven.listed) markSeen(ven.id); }, [ven.id, ven.listed]);
  const accent = accentOf((L && L.accent) || ven.accent);
  const photo = L && L.cover && photoOk ? L.cover : null;
  const price = (L && L.price) || ven.price || null;
  const tags = ((L && L.tags) || ven.tags || []).slice(0, 3);
  const links: { label: string; url: string }[] = [];
  if (L && L.booking_url) links.push({ label: 'Book', url: L.booking_url });
  if (L && L.phone) links.push({ label: 'Call', url: 'tel:' + L.phone.replace(/ /g, '') });
  if (L && L.website) links.push({ label: 'Website', url: L.website });
  if (L && L.instagram) links.push({ label: 'Insta', url: 'https://instagram.com/' + L.instagram });
  return (
    <View style={[styles.card, styles.pick, accent ? { borderColor: fade(accent, 0.55), shadowColor: accent, shadowOpacity: 0.35, shadowRadius: 18, shadowOffset: { width: 0, height: -4 } } : null]} testID="map-pick">
      {photo ? (
        <View style={styles.photo}>
          <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} resizeMode="cover" onError={() => setPhotoOk(false)} accessibilityIgnoresInvertColors />
          <LinearGradient colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.55)']} style={StyleSheet.absoluteFill} pointerEvents="none" />
          {accent ? <View style={[styles.accentBar, { backgroundColor: accent }]} /> : null}
          <Text style={styles.photoBy} numberOfLines={1}>Photo from venue</Text>
          {ven.kind ? <Text style={styles.photoKind}>{ven.kind.split('(')[0].trim()}</Text> : null}
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={[styles.round, styles.photoClose]}><Icon name="close" size={16} colour="#ffffff" /></Pressable>
        </View>
      ) : null}
      <View style={styles.pickBody}>
        <View style={styles.row}>
          <View style={styles.grow}>
            {ven.is_example ? <Text style={styles.eyebrow}>Example venue</Text> : null}
            {ven.featured ? <Text style={[styles.eyebrow, { color: accent || C.on }]} testID="pick-featured">Featured</Text> : null}
            <Text style={styles.h2} numberOfLines={2}>{ven.name}{ven.verified ? <Text style={{ color: C.on }} accessibilityLabel="Verified venue" testID="pick-verified">  ✓</Text> : null}</Text>
            {!photo && ven.kind ? <Text style={styles.small}>{ven.kind}</Text> : null}
            {L && L.about ? <Text style={styles.small} numberOfLines={2} testID="pick-about">{L.about}</Text> : null}
          </View>
          {photo ? null : <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={styles.round}><Icon name="close" size={18} colour={C.fg} /></Pressable>}
        </View>
        <View style={styles.facts}>
          {open ? (
            <View style={[styles.fact, open.open ? styles.factOpen : styles.factShut]} testID="pick-open-now">
              <View style={[styles.factDot, { backgroundColor: open.open ? C.on : C.off }]} />
              <Text style={[styles.factText, { color: open.open ? (C.dark ? C.on : '#138a4a') : C.off }]}>{open.text}</Text>
            </View>
          ) : <View style={styles.fact}><Text style={styles.factText}>{ven.closes || 'Hours unknown'}</Text></View>}
          {price !== null ? <View style={styles.fact}><Text style={styles.factText} testID="pick-price">{PRICE[price]}</Text></View> : null}
          {walk ? <View style={styles.fact}><Icon name="walk" size={13} colour={C.fg} /><Text style={styles.factText}>{walk.replace(' walk', '')}</Text></View> : null}
          {d !== null ? <View style={styles.fact}><Text style={styles.factText}>{fmtKm(d)}{geo.mine ? '' : ' from pin'}</Text></View> : null}
          {tags.map((t) => <View key={t} style={styles.fact}><Text style={styles.factText}>{t}</Text></View>)}
        </View>
        {offers.length ? (
          <View style={styles.facts} testID="pick-offers">
            {offers.slice(0, 2).map((o) => (
              <View key={o.id} style={[styles.fact, { borderColor: fade(C.on, 0.5), borderWidth: 1 }]}><Text style={[styles.factText, { color: C.dark ? C.on : '#138a4a' }]} numberOfLines={1}>{o.title} · {o.start_time}-{o.end_time}</Text></View>
            ))}
          </View>
        ) : null}
        {links.length ? (
          <View style={styles.facts} testID="pick-links">
            {links.map((l) => (
              <Pressable key={l.label} onPress={() => Linking.openURL(l.url).catch(() => {})} accessibilityRole="link" style={[styles.linkChip, { borderColor: fade(accent || C.fg, 0.5) }]}>
                <Text style={[styles.factText, { color: accent || C.fg }]}>{l.label}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <View style={styles.rateRow}>
          {ven.ratings ? <Text style={styles.small}><Text style={styles.strong}>{Number(ven.average).toFixed(1)}</Text> Cruzy ({ven.ratings})</Text> : null}
          <View style={styles.stars} accessibilityLabel={'Rate ' + ven.name}>
            <Text style={styles.small}>Rate it </Text>
            {[1, 2, 3, 4, 5].map((n) => (
              <Pressable key={n} onPress={() => onRate(n)} testID={'star-' + n} accessibilityRole="button" accessibilityLabel={'Rate ' + n + ' star' + (n > 1 ? 's' : '')}
                accessibilityState={{ selected: (ven.my_stars || 0) >= n }} style={styles.star} hitSlop={4}>
                <Text style={[styles.starText, (ven.my_stars || 0) >= n && styles.starOn]}>★</Text>
              </Pressable>
            ))}
          </View>
        </View>
        {stop ? <Button label={'Stop ' + stop.position + ' on your plan'} testID="pick-stop" onPress={onStop} />
          : crawlOff ? null : <Button label="+ Add to a plan" pressed={adding} testID="pick-add" onPress={() => setAdding((a) => !a)} />}
        {adding ? <AddToPlan f={f} venue={ven.id} targets={targets} onAddTo={onAddTo} onDone={() => setAdding(false)} /> : null}
        <Button small ghost label="Open venue" testID="pick-open" onPress={onOpen} />
      </View>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  fill: { flex: 1 },
  mapBox: { flex: 1, backgroundColor: C.dark ? '#14161c' : '#E9E6E0' },
  head: { position: 'absolute', top: 0, left: 0, right: 0, paddingBottom: 14 },
  float: { position: 'absolute', left: 10, right: 10, gap: 6 },
  pill: { backgroundColor: C.dark ? C.bg : '#FFFFFF', borderRadius: 20, borderWidth: 1, borderColor: C.line, padding: 12, gap: 8 },
  slim: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  fbtn: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 12, borderRadius: 20, backgroundColor: C.tabBg, borderWidth: 1, borderColor: C.line },
  fbtnOn: { backgroundColor: C.accent, borderColor: C.accent },
  fbtnText: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg },
  badge: { minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5, backgroundColor: RADAR, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontFamily: F.bodyBold, fontSize: 11, color: '#06210f' },
  midTag: { gap: 8 },
  midDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: GOLD },
  midText: { flex: 1, fontFamily: F.bodyBold, fontSize: 13, color: C.fg },
  label: { fontFamily: F.bodyBold, fontSize: 11, letterSpacing: 0.8, textTransform: 'uppercase', color: C.muted, marginTop: 2 },
  steps: { flexDirection: 'row', gap: 5 },
  step: { flex: 1, minHeight: 34, borderRadius: 17, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  seg: { flexDirection: 'row', padding: 3, borderRadius: 18, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },
  segBtn: { minHeight: 30, paddingHorizontal: 11, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  segOn: { backgroundColor: C.accent },
  segMid: { backgroundColor: GOLD },
  segText: { fontFamily: F.bodyBold, fontSize: 12, color: C.fg },
  segOnText: { color: C.accentInk },
  segMidText: { color: '#1a1205' },
  search: { flex: 1, minWidth: 110, flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 12, borderRadius: 20, backgroundColor: C.tabBg, borderWidth: 1, borderColor: C.line },
  input: { flex: 1, fontFamily: F.body, fontSize: 14, color: C.fg, paddingVertical: 4 },
  clear: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', gap: 6 },
  chip: { minHeight: 32, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  chipRow: { flexDirection: 'row', gap: 5 },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { fontFamily: F.bodyBold, fontSize: 12, color: C.fg },
  chipTextOn: { color: C.accentInk },
  kmChip: { minWidth: 50 },
  kmOn: { backgroundColor: RADAR, borderColor: RADAR, shadowColor: RADAR, shadowOpacity: 0.8, shadowRadius: 8, shadowOffset: { width: 0, height: 0 }, elevation: 4 },
  kmOnText: { color: '#06210f' },
  results: { flexGrow: 0, backgroundColor: C.bg, borderRadius: 16, borderWidth: 1, borderColor: C.line },
  resultsBody: { gap: 8, padding: 10 },
  fab: { position: 'absolute', right: 12, width: 46, height: 46, borderRadius: 23, backgroundColor: C.tabBg, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  fabOn: { backgroundColor: C.accent },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, gap: 6, paddingBottom: 2 },
  countRow: { flexDirection: 'row', paddingHorizontal: 12 },
  countTag: { fontFamily: F.bodyBold, fontSize: 12, color: C.fg, backgroundColor: C.tabBg, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 3, overflow: 'hidden' },
  noteTag: { marginHorizontal: 12, alignSelf: 'flex-start', fontFamily: F.body },
  deck: { paddingHorizontal: 12, gap: 8 },
  vcard: { width: CARD_W, flexDirection: 'row', alignItems: 'center', gap: 9, backgroundColor: C.dark ? '#121318' : C.surface, borderRadius: 16, borderWidth: 1, borderColor: C.line, paddingVertical: 9, paddingHorizontal: 10 },
  vic: { width: 34, height: 34, borderRadius: 17, backgroundColor: C.surface2, borderWidth: 2, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  vdot: { position: 'absolute', right: -2, bottom: -2, width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: C.bg },
  vname: { fontFamily: F.bodyBold, fontSize: 13, color: C.fg },
  vmeta: { fontFamily: F.body, fontSize: 11, color: C.muted },
  vkm: { fontFamily: F.display, fontSize: 13, color: C.fg, textAlign: 'right' },
  vsub: { fontFamily: F.body, fontSize: 10, color: C.muted, textAlign: 'right' },
  gold: { fontFamily: F.bodyBold, fontSize: 10, color: '#1a1205', backgroundColor: GOLD },
  vote: { paddingHorizontal: 11, minHeight: 30, borderRadius: 15, backgroundColor: C.surface2, alignItems: 'center', justifyContent: 'center' },
  voteOn: { backgroundColor: GOLD },
  voteText: { fontFamily: F.bodyBold, fontSize: 11, color: C.fg },
  voteOnText: { color: '#1a1205' },
  card: { backgroundColor: C.bg, borderRadius: 24, paddingVertical: 12, paddingHorizontal: 14, gap: 9, borderWidth: 1, borderColor: C.line, marginHorizontal: 8 },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: C.line },
  pick: { marginBottom: 6 },
  grow: { flex: 1, minWidth: 0 },
  title: { fontFamily: F.bodyBold, fontSize: 15, color: C.fg },
  h2: { fontFamily: F.display, fontSize: 19, color: C.fg },
  eyebrow: { fontFamily: F.bodyBold, fontSize: 11, letterSpacing: 0.8, textTransform: 'uppercase', color: C.muted },
  small: { fontFamily: F.body, fontSize: 13, lineHeight: 18, color: C.muted },
  strong: { fontFamily: F.bodyBold, color: C.fg },
  round: { width: 38, height: 38, borderRadius: 19, backgroundColor: C.surface2, alignItems: 'center', justifyContent: 'center' },
  stars: { flexDirection: 'row', alignItems: 'center', gap: 1 },
  star: { width: 24, height: 28, alignItems: 'center', justifyContent: 'center' },
  starText: { fontSize: 17, color: C.muted },
  photo: { height: 112, marginHorizontal: -14, marginTop: -12, borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden', backgroundColor: C.surface2 },
  photoKind: { position: 'absolute', left: 12, bottom: 8, fontFamily: F.bodyBold, fontSize: 11, color: '#ffffff', backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  photoBy: { position: 'absolute', right: 10, bottom: 8, maxWidth: '60%', fontFamily: F.body, fontSize: 10, color: 'rgba(255,255,255,0.85)' },
  photoClose: { position: 'absolute', top: 8, right: 8, width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(0,0,0,0.55)' },
  pickBody: { gap: 9 },
  accentBar: { position: 'absolute', left: 0, right: 0, top: 0, height: 4 },
  linkChip: { paddingHorizontal: 11, paddingVertical: 5, borderRadius: 13, borderWidth: 1 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  fact: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 11, backgroundColor: C.surface2 },
  factOpen: { backgroundColor: fade(C.on, 0.16) },
  factShut: { backgroundColor: fade(C.off, 0.16) },
  factDot: { width: 7, height: 7, borderRadius: 4 },
  factText: { fontFamily: F.bodyBold, fontSize: 12, color: C.fg },
  starGold: { color: '#FFC83D' },
  rateRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 2 },
  starOn: { color: C.thinking },

}));
