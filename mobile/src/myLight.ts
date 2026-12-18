// The colour you just picked, shared at once by every status light (dock, Home switch, logo bars). The rest of the
// app learns the new colour in a background render (see setColour in useFrendzy.ts), so without this the lights
// would wait for that render and feel laggy (Sarah, 2026-12-18).
import { useEffect, useState } from 'react';
import type { Colour } from './api';

let picked: Colour | null = null;
const seen = new Set<(c: Colour | null) => void>();

export function pickLight(c: Colour) {
  picked = c;
  seen.forEach((fn) => fn(c));
}

// The save failed: the lights go back to whatever the app has.
export function dropLight() {
  picked = null;
  seen.forEach((fn) => fn(null));
}

// Your colour as the lights should show it: the one you just picked, until the app's own copy agrees, then the app's.
export function useMyLight<T extends Colour | null | undefined>(fromApp: T): T | Colour {
  const [mine, setMine] = useState<Colour | null>(picked);
  useEffect(() => { seen.add(setMine); return () => { seen.delete(setMine); }; }, []);
  useEffect(() => { if (picked && fromApp === picked) dropLight(); }, [fromApp]);
  return mine || fromApp;
}
