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
// knockInfo is for the You page's version line: listeners on, sensor readings and knocks felt since opening.
export const knockInfo = { peak: 0, jumpMax: 0, on: 0, reads: 0, felt: 0, restarts: 0, error: '' };
// strict (the any-screen listener): only a hard, single, clean knock counts. A strong spike (over 2 g, or a 0.9 g
// jump) that is followed by 350 ms of calm. Walking, waving, picking the phone up or fiddling with it give a run
// of jolts rather than one, so they no longer count (Sarah and Adam were matched without bumping, 2026-12-15).
// The Bump sheet itself stays gentle, because there both people have chosen to bump.
export function watchKnock(onKnock: () => void, strict = false): () => void {
  if (!sensors) { knockInfo.error = 'no sensor module'; return () => {}; }
  const acc = sensors.Accelerometer;
  let sub: { remove: () => void } | null = null;
  let last = 0, prev = 1, heard = Date.now(), stopped = false;
  // A knock is a very short spike (a few milliseconds), so the phone often reads only part of it. Two signs count:
  // a strong reading (over 1.3 g) or a sudden jump between two readings (over 0.35 g), which a gentle knock gives
  // even when the peak itself is missed. Needs HIGH_SAMPLING_RATE_SENSORS (app.json): without it Android 12+ gives
  // expo-sensors only ~5 readings a second, which misses knocks (Sarah's Pixel, 2026-11-29)
  // even when the peak itself is missed. Walking and turning the phone change slowly, so they don't count.
  let count = 0, seen = 0, spike = 0, calmFrom = 0;
  const start = () => {
    try {
      acc.setUpdateInterval(16);
      sub = acc.addListener(({ x, y, z }) => {
        heard = Date.now(); knockInfo.reads += 1; count += 1;
        const g = Math.sqrt(x * x + y * y + z * z);
        const jump = Math.abs(g - prev);
        prev = g;
        if (g > knockInfo.peak) knockInfo.peak = g;
        if (jump > knockInfo.jumpMax) knockInfo.jumpMax = jump;
        if (strict) {
          if (spike) {
            const since = heard - spike;
            if (since > 80 && since < 350 && jump > 0.5) spike = 0; // more jolts follow: handling, not a knock
            else if (since >= 350) { spike = 0; last = heard; knockInfo.felt += 1; onKnock(); }
          } else if ((g > 2.0 || jump > 0.9) && heard - last > 1200 && heard - calmFrom > 400) spike = heard;
          if (jump > 0.5 && !spike) calmFrom = heard; // the phone must be fairly still just before the knock too
        } else if ((g > 1.3 || jump > 0.35) && heard - last > 1200) { last = heard; knockInfo.felt += 1; onKnock(); }
      });
    } catch (e: any) { sub = null; knockInfo.error = String((e && e.message) || e); }
  };
  start();
  if (sub) knockInfo.on += 1;
  // Some phones (seen on a Pixel) accept a listener that starts while the app is still opening but never send it a
  // reading. If nothing has arrived for 2 seconds, start the sensor again.
  const watchdog = setInterval(() => {
    // Also restart when readings come far slower than asked for (under 20 in 2.5 s): a slow sensor misses the knock.
    const got = count - seen; seen = count;
    if (stopped || (Date.now() - heard < 2000 && got >= 20)) return;
    knockInfo.restarts += 1;
    if (sub) { try { sub.remove(); } catch (e) { /* gone */ } sub = null; }
    heard = Date.now();
    start();
  }, 2500);
  return () => { stopped = true; clearInterval(watchdog); if (sub) { sub.remove(); sub = null; } knockInfo.on = Math.max(0, knockInfo.on - 1); };
}

// A firm double tap when a bump is felt or a friend is matched.
export function thud() {
  if (!haptics) return;
  try { haptics.impactAsync(haptics.ImpactFeedbackStyle.Heavy).catch(() => {}); } catch (e) { /* no motor */ }
}
