// Little native extras that came with app 1.2.0: a light buzz when you change your colour, and the shortcuts you
// get by holding the app icon (Go green, Chats). Each is looked up carefully, so an older phone build without these
// parts simply goes without (and never crashes).
import { Platform } from 'react-native';

type Haptics = typeof import('expo-haptics');
type Quick = typeof import('expo-quick-actions');
type Sensors = typeof import('expo-sensors');
let haptics: Haptics | null = null;
let quick: Quick | null = null;
let sensors: Sensors | null = null;
if (Platform.OS !== 'web') {
  try { haptics = require('expo-haptics'); } catch (e) { haptics = null; }
  try { quick = require('expo-quick-actions'); } catch (e) { quick = null; }
  try { sensors = require('expo-sensors'); } catch (e) { sensors = null; }
}

// A short tap on the phone's motor. Green gets a happy double, red a firm single, amber a light one.
export function buzz(colour: 'on' | 'thinking' | 'off') {
  if (!haptics) return;
  try {
    if (colour === 'on') haptics.notificationAsync(haptics.NotificationFeedbackType.Success).catch(() => {});
    else if (colour === 'off') haptics.impactAsync(haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    else haptics.selectionAsync().catch(() => {});
  } catch (e) { /* no motor */ }
}

// Hold the app icon: Go green, Chats, Bump to add. onPick gets 'green', 'chats' or 'bump', including for the hold that opened the app.
export function watchShortcuts(onPick: (id: string) => void): () => void {
  if (!quick) return () => {};
  let sub: { remove: () => void } | null = null;
  try {
    quick.setItems([
      { id: 'green', title: 'Go green', icon: null, params: null },
      { id: 'chats', title: 'Chats', icon: null, params: null },
      { id: 'bump', title: 'Bump to add', icon: null, params: null }
    ]).catch(() => {});
    if (quick.initial && quick.initial.id) onPick(quick.initial.id);
    sub = quick.addListener((a) => { if (a && a.id) onPick(a.id); });
  } catch (e) { /* not on this phone */ }
  return () => { if (sub) sub.remove(); };
}

// Bump to add (app 1.3.0): true when this phone can feel a knock. Older builds fall back to a Bump button.
export const canFeelKnock = !!sensors;

// Calls onKnock when the phone is knocked against another (a sharp jolt, then quiet for a second so one knock
// isn't counted twice). Returns a function that stops listening.
// For the You page's version line: how many app-wide knock listeners are on, and knocks felt since opening.
export const knockInfo = { on: 0, felt: 0, error: '' };
export function watchKnock(onKnock: () => void): () => void {
  if (!sensors) { knockInfo.error = 'no sensor module'; return () => {}; }
  let sub: { remove: () => void } | null = null;
  let last = 0, prev = 1;
  try {
    // A knock is a very short spike (a few milliseconds), so the phone often reads only part of it. Two signs count:
    // a strong reading (over 1.7 g) or a sudden jump between two readings (over 0.8 g), which a gentle knock gives
    // even when the peak itself is missed. Walking and turning the phone change slowly, so they don't count.
    sensors.Accelerometer.setUpdateInterval(16);
    sub = sensors.Accelerometer.addListener(({ x, y, z }) => {
      const g = Math.sqrt(x * x + y * y + z * z);
      const jump = Math.abs(g - prev);
      prev = g;
      const now = Date.now();
      if ((g > 1.7 || jump > 0.8) && now - last > 1200) { last = now; knockInfo.felt += 1; onKnock(); }
    });
  } catch (e: any) { sub = null; knockInfo.error = String((e && e.message) || e); }
  if (sub) knockInfo.on += 1;
  return () => { if (sub) { sub.remove(); knockInfo.on -= 1; } };
}

// A firm double tap when a bump is felt or a friend is matched.
export function thud() {
  if (!haptics) return;
  try { haptics.impactAsync(haptics.ImpactFeedbackStyle.Heavy).catch(() => {}); } catch (e) { /* no motor */ }
}
