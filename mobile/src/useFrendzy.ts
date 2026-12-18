// Keeps the signed-in person's data for the native screens: one load at start-up, then the same five-second
// poll the web app uses, plus the few taps Home can do. Ported from load(), act() and the ACT list in docs/app.js.
import { buzz } from './extras';
import { dropLight, pickLight } from './myLight';
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { addFriendByUsername, friendPhotos, loadGates, loadState, myAccount } from './api';
import type { Colour, State } from './api';
import { POLL_MS } from './config';
import { latestRead } from './reliability';
import { currentSession, rpc, tryRememberedPhone, type ApiError } from './session';

const SAVE_AFTER_MS = 350;   // quick taps on the status lights within this time are saved once, as the last one

export type Frendzy = {
  phase: 'loading' | 'ready' | 'twostep' | 'age' | 'computer' | 'failed';   // 'twostep' waits for the emailed login code, 'age' for the 18+ check; 'computer' is for venue and admin accounts, which are desktop only
  state: State | null;
  photos: Record<string, string>;
  username: string | null;
  admin: boolean;   // Cruzy staff (private.roles, read through my_role): shows the Admin portal switch. The database still refuses every admin call for anyone else.
  offline: boolean;
  error: string | null;
  toast: string | null;
  setColour: (c: Colour) => void;
  answer: (friendship: string, accept: boolean) => void;
  addFriend: (username: string) => Promise<boolean>;
  retry: () => void;
  say: (message: string) => void;
  // A tap that calls a database function, like act() in docs/app.js: taps wait their turn, the result is
  // said in a toast (or the error is), everything is read again, and the answer comes back (null if it failed).
  act: (fn: string, args?: Record<string, unknown>, okMsg?: string | null) => Promise<any>;
  acting: () => boolean;   // true while a tap is still running, so the chat poll waits as on the web
  refresh: () => Promise<void>;
  setUsername: (username: string | null) => void;   // the You page changed it
  // Runs fn after every read of the database (every five seconds while Home is open), even when nothing changed,
  // for screens that read a little more of their own each time (the Sesh Map's stops). Returns a way to stop.
  everyRead: (fn: () => void) => () => void;
};

// What a read is compared on, to tell whether anything changed: everything except the server's clock.
function stateKey(data: State): string {
  const { now: _now, ...rest } = data;
  return JSON.stringify(rest);
}
const PHOTOS_MS = 60000;   // photos change rarely: read again when the friend list changes, and otherwise once a minute

// paused: the packed web page is on screen and looking after itself, so the native poll waits.
export function useFrendzy(signedIn: boolean, paused?: boolean, sessionKey?: string): Frendzy {
  const [phase, setPhase] = useState<Frendzy['phase']>('loading');
  const [state, setState] = useState<State | null>(null);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [username, setUsername] = useState<string | null>(null);
  const [admin, setAdmin] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reads = useRef(latestRead());
  const polling = useRef(false);
  const seenDay = useRef('');
  const [toast, setToast] = useState<string | null>(null);
  // A tap still saving. A ref, not state: flipping state redrew every screen twice per tap (Sarah, 2026-12-18: lag).
  const busy = useRef(0);
  const pending = useRef<Colour | null>(null);   // a status you picked that isn't saved yet
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [tries, setTries] = useState(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  const lastKey = useRef('');
  const photosKey = useRef('');
  const photosAt = useRef(0);
  const photosJson = useRef('{}');
  const photosGen = useRef(0);   // goes up on sign-out, so a late photo answer for the last person is dropped
  const readers = useRef(new Set<() => void>());

  const say = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3600);
  }, []);

  // One quiet read of everything the screen shows. Nothing is wiped when the phone is briefly offline.
  // The screens are only drawn again when something actually changed: the poll runs every five seconds, and
  // redrawing every screen (and every friend's photo) each time was what made the app stutter.
  // freshPhotos: a tap or a refresh may have changed a photo, so they are read again whatever.
  const read = useCallback(async (quiet: boolean, freshPhotos?: boolean) => {
    const ticket = reads.current.begin();
    try {
      let data = await loadState();
      if (!alive.current || !reads.current.current(ticket)) return;
      // A status you picked but that isn't saved yet always wins over what the server still has.
      if (pending.current && data.me && data.me.colour !== pending.current) data = { ...data, me: { ...data.me, colour: pending.current } };
      const key = stateKey(data);
      if (key !== lastKey.current) {
        lastKey.current = key;
        // Background reads redraw as an interruptible background render, so a tap or a slide never waits for them.
        if (quiet) startTransition(() => setState(data)); else setState(data);
      }
      setError(null);
      setOffline(false);
      setPhase('ready');
      readers.current.forEach((fn) => { try { fn(); } catch (e) { /* one screen's extra read never stops the others */ } });
      const pk = data.me ? JSON.stringify([data.me.id].concat(data.friends.map((x) => x.id))) : '';
      if (pk && (freshPhotos || pk !== photosKey.current || Date.now() - photosAt.current > PHOTOS_MS)) {
        photosKey.current = pk; photosAt.current = Date.now();
        // Not tied to this read's ticket: the next 5-second poll used to start before a slow photo answer
        // came back and throw it away, so photos often never showed on a weak signal.
        const gen = photosGen.current;
        friendPhotos().then((p) => {
          if (!alive.current || gen !== photosGen.current) return;
          if (!p) { photosAt.current = 0; photosKey.current = ''; return; }   // failed: keep what's shown, try again next poll
          const json = JSON.stringify(p);
          if (json !== photosJson.current) { photosJson.current = json; setPhotos(p); }
        }).catch(() => {});
      }
    } catch (e) {
      const err = e as ApiError;
      if (err.signedOut || !alive.current || !reads.current.current(ticket)) return;   // the app shows the web sign-in instead
      setOffline(err.network === true);
      setError(err.message);
      setPhase((p) => (p === 'ready' ? p : 'failed'));
      if (!quiet || !err.network) say(err.message);
    }
  }, [say]);

  // Start-up: the login code and the age check have their own screens, and venue accounts are sent to a computer.
  useEffect(() => {
    alive.current = true;
    reads.current.invalidate();
    setState(null); setPhotos({}); setUsername(null); setAdmin(false); setError(null); setOffline(false);
    lastKey.current = ''; photosKey.current = ''; photosAt.current = 0; photosJson.current = '{}'; photosGen.current += 1;
    let cancelled = false;
    if (!signedIn) { setPhase('loading'); return () => { alive.current = false; reads.current.invalidate(); }; }
    setPhase('loading');
    loadGates().then(async (gates) => {
      if (cancelled || !alive.current) return;
      if (gates.twoStep) {
        // A phone that already confirmed an email code skips it (migration 0023); the gates are then read again.
        if (await tryRememberedPhone()) { if (!cancelled && alive.current) setTries((n) => n + 1); return; }
        if (!cancelled && alive.current) setPhase('twostep');
        return;
      }
      if (gates.role === 'venue') { setPhase('computer'); return; }   // venue accounts are for cruzy.au on a computer; staff use the app as normal users
      setAdmin(gates.role === 'admin');
      if (gates.ageCheck) { setPhase('age'); return; }
      myAccount().then((a) => { if (!cancelled && alive.current) setUsername((a && a.username) || null); }).catch(() => {});
      return read(false);
    }).catch((e: ApiError) => { if (!cancelled && alive.current) { setError(e.message); setOffline(e.network === true); setPhase('failed'); } });
    return () => { cancelled = true; alive.current = false; reads.current.invalidate(); };
  }, [signedIn, sessionKey, tries, read]);

  // Taps are never dropped: if one is still running, the next waits its turn.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const waiting = useRef(0);
  const act = useCallback((fn: string, args?: Record<string, unknown>, okMsg?: string | null) => {
    const owner = currentSession();
    waiting.current += 1;
    const run = () => { if (!owner || currentSession()?.user_id !== owner.user_id) return Promise.resolve(null); reads.current.invalidate(); return rpc(fn, args || {}).then(async (result) => {
      if (okMsg) say(okMsg);
      await read(true, true);
      return result;
    }, (e: ApiError) => { if (!e.signedOut) say(e.message); return null; }); };
    const p = queue.current.then(run);
    queue.current = p.then(() => {}, () => {});
    return p.finally(() => { waiting.current -= 1; });
  }, [read, say]);

  // The same poll as the web app, paused while the app is in the background.
  useEffect(() => {
    if (phase !== 'ready' || !signedIn || paused) return;
    const poll = () => {
      if (polling.current || waiting.current > 0 || busy.current > 0 || AppState.currentState !== 'active') return;
      polling.current = true;
      read(true).finally(() => { polling.current = false; });
    };
    // Once a day, tell Cruzy this person opened the app (only the day, for active-user counts; migration 0070).
    const seen = () => {
      const day = new Date().toDateString();
      if (seenDay.current === day || AppState.currentState !== 'active') return;
      seenDay.current = day;
      rpc('seen_today').catch(() => { seenDay.current = ''; });
    };
    seen();
    poll();
    const timer = setInterval(() => {
      poll();
    }, POLL_MS);
    const sub = AppState.addEventListener('change', (next) => { if (next === 'active') { seen(); poll(); } });
    return () => { clearInterval(timer); sub.remove(); };
  }, [phase, signedIn, paused, read]);

  // Status writes wait their turn; confirmed state is read back after each write. The switch, the glow and the
  // logo lights move straight away instead of waiting for the database, and go back if the change didn't save.
  // Sarah, 2026-12-18: flicking quickly between colours threw the switch back to an older one. Two causes: every tap
  // saved in turn, and the read after the first save came back with that older colour while the newer one was
  // still waiting. Now quick taps are joined into one save of the last colour, and until it is saved every read
  // shows the colour you picked, never an older one.
  const setColour = useCallback((colour: Colour) => {
    pickLight(colour);
    buzz(colour);   // a light buzz, so the switch feels like a switch
    pending.current = colour;
    // The lights themselves change at once (each keeps its own copy); the rest of the app catches up as a background
    // render that never blocks a tap or an animation frame (Sarah, 2026-12-18: switching felt laggy).
    startTransition(() => setState((s) => (s && s.me ? { ...s, me: { ...s.me, colour } } : s)));
    lastKey.current = '';
    if (saveTimer.current) clearTimeout(saveTimer.current); else busy.current += 1;
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      const want = pending.current as Colour;
      act('set_status', { new_colour: want }, { on: "You're green. Friends who are around can see it.", thinking: "You're amber.", off: "You're red. You're hidden." }[want])
        .then((r) => {
          if (pending.current !== want || saveTimer.current) return;   // a newer pick is on its way; it reads back itself
          pending.current = null;
          if (r === null) { dropLight(); lastKey.current = ''; return read(true); }
        })
        .finally(() => { busy.current -= 1; });
    }, SAVE_AFTER_MS);
  }, [act, read]);

  const answer = useCallback((friendship: string, accept: boolean) => {
    busy.current += 1;
    act('answer_friend', { p_friendship: friendship, p_accept: accept }, accept ? "You're now friends." : null)
      .finally(() => { busy.current -= 1; });
  }, [act]);

  const addFriend = useCallback(async (name: string) => {
    try {
      const r = await addFriendByUsername(name);
      if (!r || !r.ok) { say((r && r.message) || "That didn't work. Try again."); return false; }
      say(r.state === 'accepted' ? 'You and ' + r.name + ' are now friends.'
        : r.state === 'requested' ? 'Friend request sent to ' + r.name + '.' : 'You and ' + r.name + ' are already friends.');
      await read(true, true);
      return true;
    } catch (e) {
      const err = e as ApiError;
      say(err.missing ? 'Adding by username needs a database update. Send your invite link for now.' : err.message);
      return false;
    }
  }, [read, say]);

  const retry = useCallback(() => setTries((n) => n + 1), []);

  const acting = useCallback(() => waiting.current > 0, []);
  const refresh = useCallback(() => read(true, true), [read]);
  const everyRead = useCallback((fn: () => void) => {
    readers.current.add(fn);
    return () => { readers.current.delete(fn); };
  }, []);

  // The same object while nothing changed, so screens that don't need drawing again can skip it.
  return useMemo(() => ({ phase, state, photos, username, admin, offline, error, toast, setColour, answer, addFriend, retry, say, act, acting, refresh, setUsername, everyRead }),
    [phase, state, photos, username, admin, offline, error, toast, setColour, answer, addFriend, retry, say, act, acting, refresh, everyRead]);
}
