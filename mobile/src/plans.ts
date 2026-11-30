// Draft plans: a sesh or crawl you are still putting together. A draft is kept on this phone only, so nobody sees it
// (and nothing is stored in the database) until you tap Send invites. Then it becomes a planned sesh (plan_sesh,
// migrations 0025 and 0043) with its stops on the Sesh Map (crawl_add, 0027) and their rough times (0058).
// Other screens (Crews, the Map's "Add to a plan") open the planner through openPlanner(); the Home tab listens.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { addCrawlStops } from './api';
import { occasionOf, occasionTitle } from './occasions';
import { rpc } from './session';

// Who it's for: all friends, a crew, a bestie, or friends picked one by one.
export type Who = { kind: 'all' } | { kind: 'crew' | 'bestie'; id: string; label: string; members: string[] } | { kind: 'pick'; ids: string[] };
export type DraftStop = { venue: string; at: number | null };   // at: a rough time for the stop (ms), or none
// place: 'set' = you pick the place (the first stop), 'vote' = friends vote on where once it's sent.
// edit: set when the planner is changing a plan that's already sent (what it was, to send only the changes).
export type EditOf = { sesh: string; at: number; name: string; venue: string | null; stops: DraftStop[]; invited: string[]; private: boolean; emoji: string | null; colour: string | null; occasion?: string | null };
export type Draft = { id: string; name: string; at: number; who: Who; stops: DraftStop[]; place?: 'set' | 'vote'; occasion?: string | null; edit?: EditOf; updated: number };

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
  return { id: 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: '', at: nextEvening(), who: { kind: 'all' }, stops: [], updated: Date.now(), ...over };
}

/* ---------- opening the planner from anywhere ---------- */
type Open = { draft: Draft } | { list: true } | { calendar: true };
let pending: Open | null = null;
const openers = new Set<(o: Open) => void>();
export function openPlanner(draft?: Draft) {
  pending = { draft: draft || newDraft() };
  if (showHome) showHome();
  openers.forEach((f) => f(pending as Open));
}
export function openPlans() {
  pending = { list: true };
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
export function whoIds(w: Who): string[] | null {
  return w.kind === 'all' ? null : w.kind === 'pick' ? w.ids : w.members;
}
// Makes the planned sesh, names it, adds the stops in order and their times. Times are skipped quietly on a
// database without 0058. Sends back the new sesh's id.
export async function sendDraft(d: Draft): Promise<string> {
  const ids = whoIds(d.who);
  const s: any = await rpc('plan_sesh', { p_at: new Date(d.at).toISOString(), p_friends: ids && ids.length ? ids : null });
  const id: string = s && s.id;
  if (!id) throw new Error('That plan could not be made.');
  if (d.name.trim()) {
    try { await rpc('set_sesh_details', { p_sesh: id, p_name: d.name.trim().slice(0, 40), p_emoji: null, p_private: d.who.kind !== 'all', p_colour: null }); } catch (e) { /* the name is a nice-to-have */ }
  }
  const occ = occasionOf(d.occasion);   // a birthday or other occasion (0057): its emoji and theme
  if (occ) { try { await rpc('set_sesh_occasion', { p_sesh: id, p_occasion: occ.key, p_name: d.name.trim().slice(0, 40) || occasionTitle(occ), p_emoji: occ.emoji }); } catch (e) { /* nice-to-have */ } }
  if (d.place !== 'vote' && d.stops.length) {
    await addCrawlStops(id, d.stops.map((x) => x.venue));
    try { await rpc('set_sesh_venue', { p_sesh: id, p_venue: d.stops[0].venue }); } catch (e) { /* needs 0058: friends vote instead */ }
    for (const st of d.stops) {
      if (!st.at) continue;
      try { await rpc('crawl_set_time', { p_sesh: id, p_venue: st.venue, p_at: new Date(st.at).toISOString() }); } catch (e) { break; }
    }
  }
  deleteDraft(d.id);
  return id;
}

// Saves the changes to a plan that's already sent: its time, name, place, stops (order and times) and who's asked.
export async function saveEdit(d: Draft): Promise<string> {
  const e = d.edit as EditOf;
  const id = e.sesh;
  if (d.at !== e.at) await rpc('set_sesh_time', { p_sesh: id, p_at: new Date(d.at).toISOString() });
  const ids = whoIds(d.who);
  const wantPrivate = !!(ids && ids.length);
  if (d.name.trim() !== e.name || (wantPrivate && !e.private)) {
    await rpc('set_sesh_details', { p_sesh: id, p_name: d.name.trim().slice(0, 40), p_emoji: e.emoji, p_private: wantPrivate || e.private, p_colour: e.colour });
  }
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
export type CalItem = { key: string; title: string; start: number; end: number; kind: 'plan' | 'draft' | 'event' | 'invite' };
const PLAN_MS = 3 * 3600000;
export function calendarItems(seshes: { id: string; am_member: boolean; mine?: boolean; starts_at?: string | null; creator_name?: string }[], drafts: Draft[], events: { id: string; title: string; starts_at: string; ends_at: string }[]): CalItem[] {
  const out: CalItem[] = [];
  seshes.forEach((s) => {
    if (!s.starts_at) return;
    const t = new Date(s.starts_at).getTime();
    out.push({ key: 's' + s.id, title: (s as any).name || (s.mine ? 'Your plan' : ((s.creator_name || 'A friend').split(' ')[0]) + "'s plan"), start: t, end: t + PLAN_MS, kind: s.am_member ? 'plan' : 'invite' });
  });
  drafts.forEach((d) => { if (!d.edit) out.push({ key: 'd' + d.id, title: (d.name || 'Draft plan') + ' (draft)', start: d.at, end: d.at + PLAN_MS, kind: 'draft' }); });
  events.forEach((e) => {
    const a = new Date(e.starts_at).getTime(), b = new Date(e.ends_at).getTime();
    out.push({ key: 'e' + e.id, title: e.title, start: a, end: Math.max(b, a + 3600000), kind: 'event' });
  });
  return out.sort((x, y) => x.start - y.start);
}
// What else of yours is on at the same time (invites you haven't said yes to don't count against you).
export function clashesWith(start: number, end: number, items: CalItem[], skipKey?: string): CalItem[] {
  return items.filter((x) => x.key !== skipKey && x.kind !== 'invite' && x.start < end && start < x.end);
}
export const PLAN_LENGTH = PLAN_MS;
