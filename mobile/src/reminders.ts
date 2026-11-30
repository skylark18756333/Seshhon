// Plan reminders (Sarah, 2026-11-30): a notification on this phone the day before a planned sesh you're in, and an hour
// before. They're scheduled on the phone itself (no server, nothing sent anywhere) and rebuilt whenever your plans change,
// so a moved or cancelled plan never reminds you at the old time. On by default; switched off in the calendar.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import type { Sesh as SeshT } from './api';
import { fmtTime } from './theme';

const IDS = 'cruzy-reminder-ids', OFF = 'cruzy-reminders-off';
let off: boolean | null = null;
const listeners = new Set<(on: boolean) => void>();

async function isOff(): Promise<boolean> {
  if (off === null) { try { off = (await AsyncStorage.getItem(OFF)) === '1'; } catch (e) { off = false; } }
  return off;
}
export function useRemindersOn(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(true);
  useEffect(() => { isOff().then((o) => setOn(!o)); listeners.add(setOn); return () => { listeners.delete(setOn); }; }, []);
  const set = (v: boolean) => {
    off = !v;
    AsyncStorage.setItem(OFF, v ? '0' : '1').catch(() => {});
    listeners.forEach((f) => f(v));
    if (!v) clearAll(); else if (lastSeshes) syncReminders(lastSeshes, true);
  };
  return [on, set];
}

async function clearAll() {
  try {
    const raw = await AsyncStorage.getItem(IDS);
    const ids: string[] = raw ? JSON.parse(raw) : [];
    for (const id of ids) { try { await Notifications.cancelScheduledNotificationAsync(id); } catch (e) { /* already gone */ } }
    await AsyncStorage.setItem(IDS, '[]');
  } catch (e) { /* nothing to clear */ }
}

let lastKey = '', lastSeshes: SeshT[] | null = null, running = false;
// Schedules reminders for every planned sesh you're in. Cheap to call on every refresh: it only redoes the work when a
// plan's time, name or membership changed.
export async function syncReminders(seshes: SeshT[], force?: boolean) {
  if (Platform.OS === 'web') return;
  const later = seshes.filter((s) => s.am_member && s.starts_at && new Date(s.starts_at).getTime() > Date.now());
  const key = later.map((s) => s.id + '@' + s.starts_at + ':' + ((s as any).name || '')).sort().join('|');
  lastSeshes = seshes;
  if ((key === lastKey && !force) || running) return;
  running = true;
  try {
    if (await isOff()) { lastKey = key; return; }
    const perm = await Notifications.getPermissionsAsync();
    if (perm.status !== 'granted') return;   // asked for with push notifications; without it there's nothing to show
    await clearAll();
    const ids: string[] = [];
    for (const s of later.slice(0, 20)) {
      const at = new Date(s.starts_at as string).getTime();
      const title = (s as any).name || (s.mine ? 'Your plan' : (s.creator_name || 'A friend').split(' ')[0] + "'s plan");
      const when: [number, string][] = [[at - 24 * 3600000, 'Tomorrow at ' + fmtTime(at)], [at - 3600000, 'In an hour, at ' + fmtTime(at)]];
      for (const [t, body] of when) {
        if (t < Date.now() + 60000) continue;
        try {
          ids.push(await Notifications.scheduleNotificationAsync({
            content: { title: '🗓 ' + title, body, data: { screen: 'sesh', sesh: s.id } },
            trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(t), channelId: 'default' } as Notifications.NotificationTriggerInput
          }));
        } catch (e) { /* one that can't be scheduled is skipped */ }
      }
    }
    await AsyncStorage.setItem(IDS, JSON.stringify(ids));
    lastKey = key;
  } catch (e) {
    /* reminders are a nice-to-have */
  } finally {
    running = false;
  }
}
