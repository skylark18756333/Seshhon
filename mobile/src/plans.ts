// Draft plans: a sesh or crawl you are still putting together. A draft is kept on this phone only, so nobody sees it
// (and nothing is stored in the database) until you tap Send invites. Then it becomes a planned sesh (plan_sesh,
// migrations 0025 and 0043) with its stops on the Sesh Map (crawl_add, 0027) and their rough times (0058).
// Other screens (Crews, the Map's "Add to a plan") open the planner through openPlanner(); the Home tab listens.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { addCrawlStops, sendMessage } from './api';
import { saveEvent } from './savedEvents';
import { fmtWhen } from './theme';
import { occasionOf, occasionTitle } from './occasions';
import { rpc } from './session';

// Who it's for: all friends, a crew, a bestie, or friends picked one by one.
export type Who = { kind: 'all' } | { kind: 'crew' | 'bestie'; id: string; label: string; members: string[] } | { kind: 'pick'; ids: string[] };
export type DraftStop = { venue: string; at: number | null };   // at: a rough time for the stop (ms), or none
// place: 'set' = you pick one place, 'crawl' = a few stops, 'vote' = friends vote on where once it's sent (stored as
// place_mode, 0100, so the catch-up page shows only the matching tile).
// edit: set when the planner is changing a plan that's already sent (what it was, to send only the changes).
export type EditOf = { sesh: string; at: number; name: string; venue: string | null; stops: DraftStop[]; invited: string[]; private: boolean; emoji: string | null; colour: string | null; occasion?: string | null; hangout?: string | null; about?: string | null };
// Its look (0044, 0049): emoji, colour key, hangout kind and a cover photo (a small picture, kept until it's sent).
export type Draft = { id: string; name: string; at: number; who: Who; stops: DraftStop[]; place?: 'set' | 'vote' | 'crawl'; occasion?: string | null;
  emoji?: string | null; colour?: string | null; hangout?: string | null; cover?: string | null; about?: string; shortlist?: string[]; event?: PlanEvent | null; edit?: EditOf; updated: number };
// An event the sesh is for (its own section in the planner, separate from venues). Posted in the sesh chat with its link.
export type PlanEvent = { id: string; title: string; kind: string; place: string; starts_at: string; ends_at: string; source_url: string | null; lat: number | null; lng: number | null; time_to_confirm?: boolean };

const KEY = 'cruzy-plan-drafts';
const MAX = 20;
let list: Draft[] = [];
let loaded = false;
const listeners = new Set<(l: Draft[]) => void>();

// A draft whose day has been and gone for a day is dropped by itself.
const keep = (l: Draft[]) => l.filter((d) => d.at > Date.now() - 24 * 3600000).sort((a, b) => a.at - b.at).slice(0, MAX);
function changed(next: Draft[]) {
  list = keep(next);
  AsyncStorage.setItem(KEY, JSON.stringify(list)).catch(() => {});
  listeners.forEach((f) => f(list));
}
function load() {
  if (loaded) return;
  loaded = true;
  AsyncStorage.getItem(KEY).then((raw) => {
    if (!raw) return;
    try { const l = JSON.parse(raw); if (Array.isArray(l)) { list = keep(l); listeners.forEach((f) => f(list)); } } catch (e) { /* a broken copy is dropped */ }
  }).catch(() => {});
}

export function useDrafts(): Draft[] {
  const [l, setL] = useState(list);
  useEffect(() => { load(); listeners.add(setL); setL(list); return () => { listeners.delete(setL); }; }, []);
  return l;
}
export function saveDraft(d: Draft) { changed(list.filter((x) => x.id !== d.id).concat({ ...d, updated: Date.now() })); }
export function deleteDraft(id: string) { changed(list.filter((x) => x.id !== id)); }

// Tonight at the next half hour, at least an hour away, or 7:30 pm if that's later.
export function nextEvening(day?: Date): number {
  const t = new Date(Date.now() + 3600000);
  t.setMinutes(t.getMinutes() < 30 ? 30 : 60, 0, 0);
  const base = day || new Date();
  const evening = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 19, 30, 0, 0);
  return Math.max(t.getTime(), evening.getTime());
}
export function newDraft(over?: Partial<Draft>): Draft {
  return { id: 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: '', at: nextEvening(), who: { kind: 'pick', ids: [] }, stops: [], updated: Date.now(), ...over };
}

/* ---------- opening the planner from anywhere ---------- */
type Open = { draft: Draft } | { list: true } | { calendar: true } | { sesh: string };
let pending: Open | null = null;
const openers = new Set<(o: Open) => void>();
export function openPlanner(draft?: Draft) {
  pending = { draft: draft || newDraft() };
  if (showHome) showHome();
  openers.forEach((f) => f(pending as Open));
}
// Opens one catch-up's chat on Home (from Chats, now that you can be in more than one at once).
export function openSeshChat(id: string) {
  pending = { sesh: id };
  if (showHome) showHome();
  openers.forEach((f) => f(pending as Open));
}
export function openCalendarView() {
  pending = { calendar: true };
  if (showHome) showHome();
  openers.forEach((f) => f(pending as Open));
}
// The Home tab takes whatever was asked for while it wasn't showing, once.
export function usePlannerOpen(on: (o: Open) => void) {
  useEffect(() => {
    if (pending) { const p = pending; pending = null; on(p); }
    const f = (o: Open) => { pending = null; on(o); };
    openers.add(f);
    return () => { openers.delete(f); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}
// Called by App so it can switch to the Home tab when the planner is opened from another tab.
let showHome: (() => void) | null = null;
export function onPlannerOpens(f: () => void) { showHome = f; }

/* ---------- sending it ---------- */
export function modeOf(d: Draft): 'place' | 'vote' | 'crawl' { return d.place === 'vote' ? 'vote' : d.place === 'crawl' ? 'crawl' : 'place'; }
export function whoIds(w: Who): string[] | null {
  return w.kind === 'all' ? null : w.kind === 'pick' ? w.ids : w.members;
}
// Everything the planner set, put on a sesh that was just made (planned or started now). The extras are skipped
// quietly on a database without them.
async function applyDraft(id: string, d: Draft) {
  const occ = occasionOf(d.occasion);
  const name = d.name.trim().slice(0, 40) || (occ ? occasionTitle(occ) : '') || (d.event ? d.event.title.slice(0, 40) : '');
  if (name || d.emoji || d.colour || d.who.kind !== 'all') {
    try { await rpc('set_sesh_details', { p_sesh: id, p_name: name || null, p_emoji: d.emoji || (occ ? occ.emoji : null), p_private: d.who.kind !== 'all', p_colour: d.colour || null }); } catch (e) { /* the look is a nice-to-have */ }
  }
  if (occ) { try { await rpc('set_sesh_occasion', { p_sesh: id, p_occasion: occ.key, p_name: name || occasionTitle(occ), p_emoji: d.emoji || occ.emoji }); } catch (e) { /* nice-to-have */ } }
  if (d.hangout) { try { await rpc('set_sesh_hangout', { p_sesh: id, p_hangout: d.hangout }); } catch (e) { /* needs 0049 */ } }
  if (d.about && d.about.trim()) { try { await rpc('set_sesh_about', { p_sesh: id, p_about: d.about.trim() }); } catch (e) { /* needs 0064 */ } }
  if (d.cover) { try { await rpc('set_sesh_cover', { p_sesh: id, p_cover: d.cover }); } catch (e) { /* nice-to-have */ } }
  if (d.event) {
    const e = d.event;
    try { await sendMessage(id, ('\u{1F39F} The event: ' + e.title + (e.place ? ' at ' + e.place : '') + ', ' + (e.time_to_confirm ? 'time to confirm' : fmtWhen(new Date(e.starts_at).getTime())) + (e.source_url ? '. Tickets: ' + e.source_url : '')).slice(0, 500)); } catch (er) { /* the chat line is a nice-to-have */ }
    try { saveEvent(e); } catch (er) { /* nice-to-have */ }
  }
  try { await rpc('set_sesh_mode', { p_sesh: id, p_mode: modeOf(d) }); } catch (e) { /* needs 0100 */ }
  if (d.place === 'vote' && d.shortlist && d.shortlist.length) {
    for (const venue of d.shortlist.slice(0, 6)) { try { await rpc('suggest_place', { p_sesh: id, p_venue: venue }); } catch (e) { break; } }   // 0059 (6 for the organiser: 0064)
  }
  if (d.place !== 'vote' && d.stops.length) {
    await addCrawlStops(id, d.stops.map((x) => x.venue));
    try { await rpc('set_sesh_venue', { p_sesh: id, p_venue: d.stops[0].venue }); } catch (e) { /* needs 0058: friends vote instead */ }
    for (const st of d.stops) {
      if (!st.at) continue;
      try { await rpc('crawl_set_time', { p_sesh: id, p_venue: st.venue, p_at: new Date(st.at).toISOString() }); } catch (e) { break; }
    }
  }
}
// Book it in: makes the planned sesh for d.at and sends the invites. Sends back the new sesh's id.
export async function sendDraft(d: Draft): Promise<string> {
  const ids = whoIds(d.who);
  const s: any = await rpc('plan_sesh', { p_at: new Date(d.at).toISOString(), p_friends: ids && ids.length ? ids : null });
  const id: string = s && s.id;
  if (!id) throw new Error('That plan could not be made.');
  await applyDraft(id, d);
  deleteDraft(d.id);
  return id;
}
// Start now: goes green if needed, starts the sesh (open, or invite-only for the people picked) and sets it up.
export async function startDraft(d: Draft, green: boolean): Promise<string> {
  if (!green) await rpc('set_status', { new_colour: 'on' });
  const ids = whoIds(d.who);
  const s: any = ids && ids.length ? await rpc('start_private_sesh', { p_friends: ids }) : await rpc('start_sesh', {});
  const id: string = s && s.id;
  if (!id) throw new Error("That catch-up couldn't start. Try again.");
  await applyDraft(id, d);
  deleteDraft(d.id);
  return id;
}

// Saves the changes to a plan that's already sent: its time, name, place, stops (order and times) and who's asked.
export async function saveEdit(d: Draft): Promise<string> {
  const e = d.edit as EditOf;
  const id = e.sesh;
  try { await rpc('set_sesh_mode', { p_sesh: id, p_mode: modeOf(d) }); } catch (x) { /* needs 0100 */ }
  if (d.at !== e.at) await rpc('set_sesh_time', { p_sesh: id, p_at: new Date(d.at).toISOString() });
  const ids = whoIds(d.who);
  const wantPrivate = !!(ids && ids.length);
  const emoji = d.emoji === undefined ? e.emoji : d.emoji, colour = d.colour === undefined ? e.colour : d.colour;
  if (d.name.trim() !== e.name || (wantPrivate && !e.private) || emoji !== e.emoji || colour !== e.colour) {
    await rpc('set_sesh_details', { p_sesh: id, p_name: d.name.trim().slice(0, 40), p_emoji: emoji || null, p_private: wantPrivate || e.private, p_colour: colour || null });
  }
  if ((d.about || '').trim() !== (e.about || '')) { try { await rpc('set_sesh_about', { p_sesh: id, p_about: (d.about || '').trim() }); } catch (x) { /* needs 0064 */ } }
  if ((d.hangout || null) !== (e.hangout || null)) { try { await rpc('set_sesh_hangout', { p_sesh: id, p_hangout: d.hangout || null }); } catch (x) { /* needs 0049 */ } }
  if (d.cover) { try { await rpc('set_sesh_cover', { p_sesh: id, p_cover: d.cover }); } catch (x) { /* nice-to-have */ } }
  const occ = occasionOf(d.occasion);
  if ((d.occasion || null) !== (e.occasion || null) && occ) { try { await rpc('set_sesh_occasion', { p_sesh: id, p_occasion: occ.key, p_name: d.name.trim().slice(0, 40) || occasionTitle(occ), p_emoji: occ.emoji }); } catch (x) { /* nice-to-have */ } }
  if (ids && ids.length) {
    const fresh = ids.filter((x) => e.invited.indexOf(x) < 0);
    if (fresh.length) await rpc('invite_to_sesh', { p_sesh: id, p_friends: fresh });
  }
  const stops = d.place === 'vote' ? [] : d.stops;
  const keepIds = stops.map((x) => x.venue);
  for (const old of e.stops) if (keepIds.indexOf(old.venue) < 0) await rpc('crawl_remove', { p_sesh: id, p_venue: old.venue });
  const added = keepIds.filter((v) => !e.stops.some((o) => o.venue === v));
  if (added.length) await addCrawlStops(id, added);
  if (keepIds.length > 1) { try { await rpc('crawl_set_order', { p_sesh: id, p_venues: keepIds }); } catch (x) { /* needs 0058 */ } }
  for (const st of stops) {
    const was = e.stops.find((o) => o.venue === st.venue);
    if ((was ? was.at : null) !== st.at) { try { await rpc('crawl_set_time', { p_sesh: id, p_venue: st.venue, p_at: st.at ? new Date(st.at).toISOString() : null }); } catch (x) { break; } }
  }
  const venue = d.place === 'vote' ? null : (stops[0] ? stops[0].venue : e.venue);
  if (venue !== e.venue) { try { await rpc('set_sesh_venue', { p_sesh: id, p_venue: venue }); } catch (x) { /* needs 0058 */ } }
  return id;
}

/* ---------- clashes ---------- */
// Everything on your calendar: plans you're in, your drafts and events you saved. A plan counts as 3 hours.
export type CalItem = { key: string; title: string; start: number; end: number; kind: 'plan' | 'draft' | 'event' | 'invite' | 'friend' | 'busy'; allDay?: boolean };   // busy = your phone calendar (deviceCalendar.ts)
const PLAN_MS = 3 * 3600000;
export function calendarItems(seshes: { id: string; am_member: boolean; mine?: boolean; starts_at?: string | null; creator_name?: string }[], drafts: Draft[], events: { id: string; title: string; starts_at: string; ends_at: string }[]): CalItem[] {
  const out: CalItem[] = [];
  seshes.forEach((s) => {
    if (!s.starts_at) return;
    const t = new Date(s.starts_at).getTime();
    out.push({ key: 's' + s.id, title: (s as any).name || (s.mine ? 'Your plan' : ((s.creator_name || 'A friend').split(' ')[0]) + "'s plan"), start: t, end: t + PLAN_MS, kind: s.am_member ? 'plan' : 'invite' });
  });
  drafts.forEach((d) => { if (!d.edit) out.push({ key: 'd' + d.id, title: d.name || 'Untitled plan', start: d.at, end: d.at + PLAN_MS, kind: 'draft' }); });
  events.forEach((e) => {
    const a = new Date(e.starts_at).getTime(), b = new Date(e.ends_at).getTime();
    out.push({ key: 'e' + e.id, title: e.title, start: a, end: Math.max(b, a + 3600000), kind: 'event' });
  });
  return out.sort((x, y) => x.start - y.start);
}
// What else of yours is on at the same time (invites you haven't said yes to don't count against you).
export function clashesWith(start: number, end: number, items: CalItem[], skipKey?: string): CalItem[] {
  return items.filter((x) => x.key !== skipKey && x.kind !== 'invite' && x.kind !== 'friend' && x.start < end && start < x.end);
}
export const PLAN_LENGTH = PLAN_MS;
