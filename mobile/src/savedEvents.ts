// Events saved to your Cruzy calendar ("Add to Cruzy calendar" on an event). They are kept on this phone only, not in
// the database, so nothing new is shared and no SQL is needed. Finished events drop off by themselves.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

export type SavedEvent = {
  id: string; title: string; kind: string; place: string; starts_at: string; ends_at: string;
  source_url: string | null; lat: number | null; lng: number | null; time_to_confirm?: boolean;
};

const KEY = 'cruzy-saved-events';
let list: SavedEvent[] = [];
let loaded = false;
const listeners = new Set<(l: SavedEvent[]) => void>();

const live = (l: SavedEvent[]) => l.filter((e) => new Date(e.ends_at).getTime() > Date.now());
function changed(next: SavedEvent[]) {
  list = live(next).sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());
  AsyncStorage.setItem(KEY, JSON.stringify(list)).catch(() => {});
  listeners.forEach((f) => f(list));
}
function load() {
  if (loaded) return;
  loaded = true;
  AsyncStorage.getItem(KEY).then((raw) => {
    if (!raw) return;
    try { const l = JSON.parse(raw); if (Array.isArray(l)) { list = live(l); listeners.forEach((f) => f(list)); } } catch (e) { /* a broken copy is dropped */ }
  }).catch(() => {});
}

export function isSaved(id: string): boolean { return list.some((e) => e.id === id); }
export function saveEvent(e: SavedEvent) {
  const keep: SavedEvent = { id: e.id, title: e.title, kind: e.kind, place: e.place, starts_at: e.starts_at, ends_at: e.ends_at,
    source_url: e.source_url, lat: e.lat, lng: e.lng, time_to_confirm: e.time_to_confirm };
  changed(list.filter((x) => x.id !== e.id).concat(keep));
}
export function unsaveEvent(id: string) { changed(list.filter((x) => x.id !== id)); }

export function useSavedEvents(): SavedEvent[] {
  const [l, setL] = useState(list);
  useEffect(() => {
    load();
    listeners.add(setL);
    setL(list);
    return () => { listeners.delete(setL); };
  }, []);
  return l;
}
