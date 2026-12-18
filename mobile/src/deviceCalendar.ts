// "Show my phone calendar" on Your plans (Sarah, 2026-12-15): an opt-in, read-only look at the calendars on this phone,
// which on Android includes Google Calendar (it syncs to the phone). Your own events show as grey "busy" entries and
// count as clashes with plans. Nothing is written to your calendar and nothing is sent anywhere: the events are read
// on the phone each time the calendar opens and never stored. Off by default; switched on under the calendar's cog.
// Needs the APK built with expo-calendar (READ_CALENDAR only; WRITE_CALENDAR is blocked in app.json). On older APKs
// and the website the native module isn't there, so the switch is hidden and nothing here runs.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { useEffect, useState } from 'react';
import { PermissionsAndroid, Platform } from 'react-native';

export type BusyItem = { key: string; title: string; start: number; end: number; allDay: boolean };

export const PHONE_CALENDAR_AVAILABLE: boolean = Platform.OS === 'android' && (() => {
  try { return !!requireOptionalNativeModule('CalendarNext'); } catch (e) { return false; }
})();

const ON_KEY = 'cruzy-phone-calendar-on';
let on: boolean | null = null;
const listeners = new Set<(v: boolean) => void>();

async function askPermission(): Promise<boolean> {
  try {
    const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.READ_CALENDAR);
    return r === PermissionsAndroid.RESULTS.GRANTED;
  } catch (e) { return false; }
}
async function hasPermission(): Promise<boolean> {
  try { return await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_CALENDAR); } catch (e) { return false; }
}

// [on, set]. Turning it on asks Android for calendar access; if that's refused it stays off and set() returns false.
export function usePhoneCalendarOn(): [boolean, (v: boolean) => Promise<boolean>] {
  const [v, setV] = useState(!!on);
  useEffect(() => {
    listeners.add(setV);
    if (on === null && PHONE_CALENDAR_AVAILABLE) {
      AsyncStorage.getItem(ON_KEY).then(async (s) => {
        on = s === '1' && (await hasPermission());   // permission taken away in Android settings: treat as off
        listeners.forEach((f) => f(!!on));
      }, () => {});
    }
    return () => { listeners.delete(setV); };
  }, []);
  const set = async (want: boolean) => {
    if (want && !(await askPermission())) return false;
    on = want;
    AsyncStorage.setItem(ON_KEY, want ? '1' : '0').catch(() => {});
    listeners.forEach((f) => f(want));
    return true;
  };
  return [v, set];
}

// The calendars the phone shows (Google, Samsung and others; hidden ones stay out). People can switch any of them off,
// e.g. a work calendar (Sarah, 2026-12-17: personal yes, work no).
export type PhoneCal = { id: string; title: string; account: string; colour: string };
export async function phoneCalendars(): Promise<PhoneCal[]> {
  if (!PHONE_CALENDAR_AVAILABLE) return [];
  // Loaded only here, so older APKs without the native module never load it.
  const Cal = require('expo-calendar') as typeof import('expo-calendar');
  const cals = (await Cal.getCalendars(Cal.EntityTypes.EVENT)).filter((c) => c.isVisible !== false);
  return cals.map((c) => ({ id: c.id, title: c.title || c.name || 'Calendar', account: (c.source && c.source.name) || c.ownerAccount || '', colour: c.color || '#8A8FA3' }));
}
const OFF_CALS = 'cruzy-phone-calendars-off';
let offCals: string[] | null = null;
const calListeners = new Set<(ids: string[]) => void>();
export function useOffCalendars(): [string[], (id: string) => void] {
  const [ids, setIds] = useState<string[]>(offCals || []);
  useEffect(() => {
    calListeners.add(setIds);
    if (offCals === null) AsyncStorage.getItem(OFF_CALS).then((s) => { offCals = s ? JSON.parse(s) : []; calListeners.forEach((f) => f(offCals as string[])); }, () => {});
    return () => { calListeners.delete(setIds); };
  }, []);
  const toggle = (id: string) => {
    const cur = offCals || [];
    offCals = cur.includes(id) ? cur.filter((x) => x !== id) : cur.concat(id);
    AsyncStorage.setItem(OFF_CALS, JSON.stringify(offCals)).catch(() => {});
    calListeners.forEach((f) => f(offCals as string[]));
  };
  return [ids, toggle];
}

// Your phone's events between two times, from the calendars you haven't switched off.
export async function phoneEvents(from: Date, to: Date, off: string[] = []): Promise<BusyItem[]> {
  if (!PHONE_CALENDAR_AVAILABLE) return [];
  const Cal = require('expo-calendar') as typeof import('expo-calendar');
  const cals = (await Cal.getCalendars(Cal.EntityTypes.EVENT)).filter((c) => c.isVisible !== false && !off.includes(c.id));
  if (!cals.length) return [];
  const evs = await Cal.listEvents(cals.map((c) => c.id), from, to);
  return evs.map((e, i) => {
    let start = new Date(e.startDate).getTime(), end = new Date(e.endDate).getTime();
    if (e.allDay) {   // Android keeps all-day events at UTC midnight: move them to midnight here so they land on the right day
      const a = new Date(start), b = new Date(end);
      start = new Date(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate()).getTime();
      end = new Date(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate()).getTime();
    }
    return { key: 'p' + (e.id || i) + '-' + start, title: e.title || 'Busy', start, end: Math.max(end, start + 60000), allDay: !!e.allDay };
  }).filter((x) => !isNaN(x.start));
}

// The phone's events for the months the calendar is showing, re-read when the range changes or it's switched on.
export function usePhoneEvents(on: boolean, from: Date, to: Date, off: string[] = []): BusyItem[] {
  const [items, setItems] = useState<BusyItem[]>([]);
  const k = from.getTime() + '-' + to.getTime() + '-' + off.join(',');
  useEffect(() => {
    if (!on) { setItems([]); return; }
    let live = true;
    phoneEvents(from, to, off).then((l) => { if (live) setItems(l); }, () => { if (live) setItems([]); });
    return () => { live = false; };
  }, [on, k]); // eslint-disable-line react-hooks/exhaustive-deps
  return items;
}

// Phone calendar items people hide from Cruzy (Sarah, 2026-12-18: a repeating "Get up and move" filled her day).
// Hide one item (its key), or every item with that name (repeats). Read only: nothing changes in the phone's calendar,
// and the list stays on this phone.
const HIDDEN = 'cruzy-phone-hidden';
export type Hidden = { keys: string[]; titles: string[] };
let hidden: Hidden | null = null;
const hiddenListeners = new Set<(h: Hidden) => void>();
const saveHidden = (h: Hidden) => {
  hidden = h;
  AsyncStorage.setItem(HIDDEN, JSON.stringify(h)).catch(() => {});
  hiddenListeners.forEach((f) => f(h));
};
export function useHiddenPhoneItems(): { hidden: Hidden; hideOne: (key: string) => void; hideAll: (title: string) => void; showAll: () => void } {
  const [h, setH] = useState<Hidden>(hidden || { keys: [], titles: [] });
  useEffect(() => {
    hiddenListeners.add(setH);
    if (hidden === null) {
      AsyncStorage.getItem(HIDDEN).then((s) => {
        let v: Hidden = { keys: [], titles: [] };
        try { const p = s ? JSON.parse(s) : null; if (p) v = { keys: p.keys || [], titles: p.titles || [] }; } catch (e) { /* keep empty */ }
        hidden = v;
        hiddenListeners.forEach((f) => f(v));
      }, () => {});
    }
    return () => { hiddenListeners.delete(setH); };
  }, []);
  const cur = () => hidden || { keys: [], titles: [] };
  return {
    hidden: h,
    hideOne: (key) => { const c = cur(); if (!c.keys.includes(key)) saveHidden({ ...c, keys: c.keys.concat(key).slice(-500) }); },
    hideAll: (title) => { const c = cur(); const t = title.trim().toLowerCase(); if (!c.titles.includes(t)) saveHidden({ ...c, titles: c.titles.concat(t) }); },
    showAll: () => saveHidden({ keys: [], titles: [] }),
  };
}
export const isHidden = (h: Hidden, b: { key: string; title: string }) => h.keys.includes(b.key) || h.titles.includes(b.title.trim().toLowerCase());
