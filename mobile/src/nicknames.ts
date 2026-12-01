// Nicknames between two friends (migration 0056_nicknames): what you call a friend is seen only by the two of you;
// everyone else still sees their normal name. Read once and kept while the app is open.
import { useEffect, useState } from 'react';
import { rpc } from './session';

export type Nicks = { given: Record<string, string>; got: Record<string, string> };
let nicks: Nicks = { given: {}, got: {} };
let loaded = false;
const subs = new Set<(n: Nicks) => void>();
const tell = (n: Nicks) => { nicks = n; subs.forEach((s) => s(n)); };
const clean = (d: any): Nicks => ({ given: (d && d.given) || {}, got: (d && d.got) || {} });

export function loadNicknames(): void {
  rpc('my_nicknames').then((d: any) => { loaded = true; tell(clean(d)); }, () => {});   // not run yet: no nicknames
}
export function setNickname(friend: string, name: string): Promise<void> {
  return rpc('set_nickname', { p_friend: friend, p_nickname: name }).then((d: any) => tell(clean(d)));
}
export function useNicknames(): Nicks {
  const [n, setN] = useState(nicks);
  useEffect(() => { subs.add(setN); if (!loaded) loadNicknames(); return () => { subs.delete(setN); }; }, []);
  return n;
}
