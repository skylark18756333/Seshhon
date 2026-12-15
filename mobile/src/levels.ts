// Levels and what each one unlocks (Sarah, 2026-12-15). XP only counts meeting up with friends, plus a bonus for
// each badge (migration 0091). Rewards are looks and perks in the app, never drinks or venue deals.
// The database checks the theme and frame unlocks; the reaction pack and bubble colour are checked here.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { rpc } from './session';

// XP needed to reach a level: 50 x (level - 1)^2, as in migrations 0040 and 0091.
export const xpFor = (level: number) => 50 * (level - 1) * (level - 1);
export const TOP_LEVEL = 20;

export function rankOf(level: number): string {
  return level >= 20 ? 'Hall of Fame' : level >= 15 ? 'Icon' : level >= 10 ? 'Legend' : level >= 6 ? 'Night Owl' : level >= 3 ? 'Local' : 'Fresh Face';
}

export type Reward = { level: number; title?: string; gets: string[] };
export const REWARDS: Reward[] = [
  { level: 1, title: 'Fresh Face', gets: ['Your page, badges and quests'] },
  { level: 2, gets: ['Pulse photo frame: your status ring breathes'] },
  { level: 3, title: 'Local', gets: ['Aurora and Ember page themes'] },
  { level: 5, gets: ['Spectrum frame: a rainbow that turns', 'Pick your chat bubble colour'] },
  { level: 6, title: 'Night Owl', gets: ['New title on your page'] },
  { level: 7, gets: ['Extra reaction pack in chats'] },
  { level: 10, title: 'Legend', gets: ['Holo gem photo frame', 'Your name glows on your page'] },
  { level: 15, title: 'Icon', gets: ['Sparkle cover effects', 'Early access to new features'] },
  { level: 20, title: 'Hall of Fame', gets: ['Gold name on your page', 'A vote on what Cruzy builds next'] }
];

// Unlock levels for page themes and photo frames. Anything not listed is free.
export const THEME_LEVEL: Record<string, number> = { aurora: 3, ember: 3 };
export const FRAME_LEVEL: Record<string, number> = { pulse: 2, spectrum: 5, holo: 10 };
export const REACTION_PACK_LEVEL = 7;
export const BUBBLE_LEVEL = 5;
export const EXTRA_REACTIONS = ['🥳', '🫶', '✨', '😎', '💃', '🕺'];

// Your own level, fetched once and shared by every screen that needs it.
let mine = 0;
let asked = false;
const levelListeners = new Set<(n: number) => void>();
export function setMyLevel(n: number) {
  if (n && n !== mine) { mine = n; levelListeners.forEach((f) => f(n)); }
}
export function useMyLevel(): number {
  const [n, setN] = useState(mine);
  useEffect(() => {
    levelListeners.add(setN);
    if (!asked) {
      asked = true;
      rpc('my_level').then((d: any) => setMyLevel(Number(d && d.level) || 0), () => { asked = false; });
    }
    return () => { levelListeners.delete(setN); };
  }, []);
  return n;
}

// Chat bubble colour (level 5): kept on this phone only. '' means the app's usual colour.
export const BUBBLES: { key: string; name: string; bg: string; ink: string }[] = [
  { key: '', name: 'Usual', bg: '', ink: '' },
  { key: 'pink', name: 'Pink', bg: '#FF4FA3', ink: '#fff' },
  { key: 'sky', name: 'Sky', bg: '#1FB6FF', ink: '#04121F' },
  { key: 'mint', name: 'Mint', bg: '#3DDC84', ink: '#05140B' },
  { key: 'gold', name: 'Gold', bg: '#FFC83D', ink: '#1A1200' },
  { key: 'violet', name: 'Violet', bg: '#8B5CFF', ink: '#fff' }
];
const BUBBLE_KEY = 'cruzy-bubble-colour';
let bubble = '';
let bubbleLoaded = false;
const bubbleListeners = new Set<(k: string) => void>();
export function setBubble(k: string) {
  bubble = k;
  AsyncStorage.setItem(BUBBLE_KEY, k).catch(() => {});
  bubbleListeners.forEach((f) => f(k));
}
// The colour of your own bubbles, or null for the usual one (also when you're under level 5).
export function useBubble(): { bg: string; ink: string } | null {
  const [k, setK] = useState(bubble);
  const level = useMyLevel();
  useEffect(() => {
    bubbleListeners.add(setK);
    if (!bubbleLoaded) {
      bubbleLoaded = true;
      AsyncStorage.getItem(BUBBLE_KEY).then((v) => { if (v) { bubble = v; bubbleListeners.forEach((f) => f(v)); } }).catch(() => {});
    }
    return () => { bubbleListeners.delete(setK); };
  }, []);
  const b = BUBBLES.filter((x) => x.key === k)[0];
  return b && b.key && level >= BUBBLE_LEVEL ? { bg: b.bg, ink: b.ink } : null;
}
export function useBubbleKey(): string {
  const [k, setK] = useState(bubble);
  useEffect(() => { bubbleListeners.add(setK); return () => { bubbleListeners.delete(setK); }; }, []);
  return k;
}
