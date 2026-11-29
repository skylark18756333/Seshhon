// Birthdays (Sarah, 2026-11-29, migration 0057). Your birthday is its own opt-in, off until you turn it on: day and
// month only, never the year or your age (sign-up's date of birth is only used to check age and is never kept).
// You pick who sees it: just you, besties, or all friends. The balloons and "show friends' birthdays" are kept on
// this phone; the cake on your photo is saved with your birthday so friends see it. Nothing here earns points.
// An older database without 0057 just shows nothing.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { rpc } from './session';

export type Who = 'me' | 'besties' | 'friends';
export type MyBirthday = { day: number; month: number; who: Who; cake: boolean };
export type FriendBirthday = { user_id: string; day: number; month: number; cake: boolean };
export type Prefs = { balloons: boolean; friends: boolean };

const PREFS_KEY = 'cruzy-birthday-prefs';
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

type Store = { ready: boolean; mine: MyBirthday | null; friends: FriendBirthday[]; prefs: Prefs; myId: string | null; at: number };
let store: Store = { ready: false, mine: null, friends: [], prefs: { balloons: true, friends: true }, myId: null, at: 0 };
const subs = new Set<() => void>();
const tell = () => subs.forEach((s) => s());
let loading: Promise<void> | null = null;

// Read again at most every 10 minutes, unless forced.
export function loadBirthdays(myId: string | null, force?: boolean): Promise<void> {
  if (myId !== store.myId) { store = { ...store, myId, ready: false, mine: null, friends: [], at: 0 }; force = true; }
  if (!myId) return Promise.resolve();
  if (!force && store.at > Date.now() - 600000) return Promise.resolve();
  if (loading) return loading;
  loading = Promise.all([
    rpc<MyBirthday | null>('my_birthday').catch(() => undefined),
    rpc<FriendBirthday[]>('friend_birthdays').catch(() => undefined),
    AsyncStorage.getItem(PREFS_KEY).catch(() => null)
  ]).then(([m, fr, p]) => {
    let prefs = store.prefs;
    try { if (p) prefs = { ...prefs, ...JSON.parse(p) }; } catch { /* keep the defaults */ }
    store = { ...store, ready: m !== undefined, mine: m || null, friends: Array.isArray(fr) ? fr : [], prefs, at: Date.now() };
    tell();
  }).finally(() => { loading = null; });
  return loading;
}

export function saveMyBirthday(b: MyBirthday | null): Promise<MyBirthday | null> {
  return rpc<MyBirthday | null>('set_my_birthday', b ? { p_day: b.day, p_month: b.month, p_who: b.who, p_cake: b.cake } : { p_day: null, p_month: null, p_who: null, p_cake: null })
    .then((m) => { store = { ...store, mine: m || null }; tell(); return m || null; });
}

export function setPrefs(p: Partial<Prefs>) {
  store = { ...store, prefs: { ...store.prefs, ...p } };
  AsyncStorage.setItem(PREFS_KEY, JSON.stringify(store.prefs)).catch(() => {});
  tell();
}

export function useBirthdays(): Store {
  const [s, set] = useState(store);
  useEffect(() => { const f = () => set(store); subs.add(f); f(); return () => { subs.delete(f); }; }, []);
  return s;
}

// Is it this day and month today (on this phone's clock)? A 29 February birthday is on the 28th in other years.
export function isToday(day: number, month: number, now = new Date()): boolean {
  const y = now.getFullYear();
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const d = month === 2 && day === 29 && !leap ? 28 : day;
  return now.getDate() === d && now.getMonth() + 1 === month;
}

// Days from today to the next one (0 is today).
export function daysUntil(day: number, month: number, now = new Date()): number {
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (let i = 0; i < 367; i++) {
    const d = new Date(t); d.setDate(t.getDate() + i);
    if (isToday(day, month, d)) return i;
  }
  return 999;
}

// The next date of it, at 7 pm (or tonight at the next half hour, if it's today and 7 pm has passed).
export function nextBirthdayAt(day: number, month: number): number {
  const now = new Date();
  const n = daysUntil(day, month, now);
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, 19, 0, 0, 0);
  if (d.getTime() < Date.now() + 3600000) { const t = new Date(Date.now() + 3600000); t.setMinutes(t.getMinutes() < 30 ? 30 : 60, 0, 0); return t.getTime(); }
  return d.getTime();
}

// Whose photo gets a little cake today: friends who share their birthday with you and left the cake on, and you.
export function useCakeToday(id: string): boolean {
  const s = useBirthdays();
  if (s.mine && id === s.myId) return s.mine.cake && isToday(s.mine.day, s.mine.month);
  if (!s.prefs.friends) return false;
  return s.friends.some((b) => b.user_id === id && b.cake && isToday(b.day, b.month));
}
