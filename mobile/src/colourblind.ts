// Colourblind help (Sarah, 2026-12-18): the status card shows no words by default, just the lights. With this on
// (You > Look), the card also says "You're red / amber / green." Kept on this phone only.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

const KEY = 'cruzy-colourblind';
let on = false;
let loaded = false;
const seen = new Set<(v: boolean) => void>();

AsyncStorage.getItem(KEY).then((v) => { loaded = true; on = v === '1'; seen.forEach((fn) => fn(on)); }).catch(() => { loaded = true; });

export function setColourblind(v: boolean) {
  on = v;
  seen.forEach((fn) => fn(v));
  AsyncStorage.setItem(KEY, v ? '1' : '0').catch(() => {});
}

export function useColourblind(): boolean {
  const [v, setV] = useState(on);
  useEffect(() => { seen.add(setV); if (loaded) setV(on); return () => { seen.delete(setV); }; }, []);
  return v;
}
