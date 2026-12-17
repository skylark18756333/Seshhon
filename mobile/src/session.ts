// The sign-in and the two ways of talking to the database, ported from docs/app.js.
// The app owns the sign-in: it is kept in the phone's secure storage (expo-secure-store), handed to the packed
// web page before the page's own scripts run, and saved again whenever the page says it changed (sign-up,
// login, refresh, log out). The web page keeps its copy in localStorage under the same key.
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { decodeBase64, encodeUTF8 } from 'tweetnacl-util';
import { API_KEY, API_URL } from './config';
import { request } from './reliability';

export const SESSION_KEY = 'seshhon-session-v1';
// Other things the web page keeps in its own storage that the native screens also change (see pageStore below).
export const DEVICE_KEY = 'seshhon-remembered-phone';   // per account: the secret that lets this phone skip the email code
export const LAST_USER_KEY = 'seshhon-last-username';    // filled in on the login screen next time
export const TOUR_KEY = 'seshhon-tour-pending';          // the walkthrough still to show after sign-up
export const PAGE_KEYS = [DEVICE_KEY, LAST_USER_KEY, TOUR_KEY];
const PAGE_STORE_KEY = 'seshhon-page-store';
// Kept by the native sign-up and login screens (the web page keeps the same things in its own storage).
const INVITE_KEY = 'seshhon-pending-invite';   // the invite code from a link, until the friend request is sent
const UNDERAGE_KEY = 'seshhon-under-18';       // this phone was told Cruzy is for 18 and over
const AGE_DEVICE_KEY = 'seshhon-age-device';   // a random id for this phone, so 3 failed age checks block the phone (0097)
const AGE_BLOCKED_KEY = 'seshhon-age-blocked'; // this phone used up its 3 age check tries

export type Session = {
  access_token: string;
  refresh_token: string;
  expires_at: number;   // seconds since 1970, the way Supabase gives it
  user_id: string | null;
};

// An error from the database or from signing in, with the extra marks the screens look at.
export type ApiError = Error & { status?: number; code?: string; signedOut?: boolean; missing?: boolean; network?: boolean };

/* ---------- where the sign-in is kept ---------- */
// The phone keeps it in secure storage. In a browser (Expo's web target, used for trying the screens out)
// there is no secure storage, so it sits in localStorage, the same place the web app keeps it.
async function readStored(key = SESSION_KEY): Promise<string | null> {
  try {
    if (Platform.OS === 'web') return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
    return await SecureStore.getItemAsync(key);
  } catch (e) { return null; }
}
function writeStored(text: string | null, key = SESSION_KEY) {
  try {
    if (Platform.OS === 'web') {
      if (typeof localStorage === 'undefined') return;
      if (text === null) localStorage.removeItem(key); else localStorage.setItem(key, text);
      return;
    }
    if (text === null) SecureStore.deleteItemAsync(key).catch(() => {});
    else SecureStore.setItemAsync(key, text).catch(() => {});
  } catch (e) {}
}

/* ---------- the web page's other stored things ---------- */
// The native You page does things the web page used to do itself: it remembers this phone after an email
// code (so the next login on it skips the code), notes the username for the login screen, and on log out or
// delete clears the walkthrough flag, the username and the remembered phone. Those live in the web page's own
// storage, which the native side can't reach directly. So the app keeps its own copy here (in secure
// storage, as the remembered-phone token is a secret), hands it to the page before the page's scripts run,
// and the page reports back whenever it changes one itself.
// A value is the exact text the page keeps (JSON), or null for "not there". A key the app has never heard
// about is left as the page has it. The remembered phones are per account, so they are merged instead of
// replaced: an account set to null here is taken off the page's list.
let pageStore: Record<string, string | null> = {};
async function loadPageStore() {
  const text = await readStored(PAGE_STORE_KEY);
  try { const p = text ? JSON.parse(text) : null; pageStore = p && typeof p === 'object' ? p : {}; } catch (e) { pageStore = {}; }
  invite = await readStored(INVITE_KEY);
  underage = (await readStored(UNDERAGE_KEY)) === '1';
  ageBlocked = (await readStored(AGE_BLOCKED_KEY)) === '1';
  ageDevice = await readStored(AGE_DEVICE_KEY);
  if (!ageDevice) {
    let id = '';
    for (let i = 0; i < 32; i++) id += Math.floor(Math.random() * 16).toString(16);
    ageDevice = 'ph-' + Date.now().toString(36) + '-' + id;
    writeStored(ageDevice, AGE_DEVICE_KEY);
  }
}
let ageBlocked = false;
let ageDevice: string | null = null;
// The 18+ check's 3 tries are used up on this phone (ageBlocked in docs/app.js): sign-up shows only the blocked screen.
export function isAgeBlocked(): boolean { return ageBlocked; }
export function setAgeBlocked() { ageBlocked = true; writeStored('1', AGE_BLOCKED_KEY); }
// Sent with each age check, so the server can block the phone after 3 failed tries (it keeps only a hash).
export function ageCheckDevice(): string | null { return ageDevice; }
let invite: string | null = null;
let underage = false;
// An invite link was opened (INVITE_KEY in docs/app.js): kept until someone is signed in and the request is sent.
export function pendingInvite(): string | null { return invite; }
export function setPendingInvite(code: string | null) {
  invite = code ? String(code).slice(0, 16) : null;
  writeStored(invite, INVITE_KEY);
}
// Under 18 on the sign-up screen: this phone only shows the "18 and over" screen from then on (UNDERAGE_KEY).
export function isUnderage(): boolean { return underage; }
export function setUnderage() { underage = true; writeStored('1', UNDERAGE_KEY); }
function savePageStore() { writeStored(JSON.stringify(pageStore), PAGE_STORE_KEY); }
// The page said it changed one of these itself (sign-up, login, the walkthrough).
export function pageStored(key: string, value: string | null) {
  if (PAGE_KEYS.indexOf(key) < 0) return;
  pageStore[key] = value;
  savePageStore();
}
function setPageValue(key: string, value: unknown) {
  pageStore[key] = value === null || value === undefined ? null : JSON.stringify(value);
  savePageStore();
}
export function rememberUsername(username: string | null) { setPageValue(LAST_USER_KEY, username); }
// The username used last time, filled in on the login screen.
export function lastUsername(): string {
  try { const v = JSON.parse(pageStore[LAST_USER_KEY] || 'null'); return typeof v === 'string' ? v : ''; } catch (e) { return ''; }
}
export function clearTour() { setPageValue(TOUR_KEY, null); }
// The walkthrough is set at sign-up and cleared once it is finished or skipped, so closing the app mid-tour shows it again.
export function setTourPending() { setPageValue(TOUR_KEY, true); }
export function tourPending(): boolean { return !!pageStore[TOUR_KEY] && pageStore[TOUR_KEY] !== 'null'; }
function phones(): Record<string, string | null> {
  try { const p = JSON.parse(pageStore[DEVICE_KEY] || 'null'); return p && typeof p === 'object' ? p : {}; } catch (e) { return {}; }
}
export function forgetPhone(userId: string) {
  const all = phones();
  all[userId] = null;
  pageStore[DEVICE_KEY] = JSON.stringify(all);
  savePageStore();
}
// rememberPhone in docs/app.js: after the email code, this phone keeps a secret that skips the code for 30 days.
export function rememberPhone(): Promise<void> {
  const uid = session && session.user_id;
  if (!uid) return Promise.resolve();
  return rpc<string | null>('two_step_remember_device').then((token) => {
    const all = phones();
    all[uid] = token || null;
    pageStore[DEVICE_KEY] = JSON.stringify(all);
    savePageStore();
  }, () => {});   // an older database without it: the code is just asked for next time
}
// tryRememberedPhone in docs/app.js: a phone that confirmed an email code skips it at its next logins.
export async function tryRememberedPhone(): Promise<boolean> {
  const uid = session && session.user_id, token = uid && phones()[uid];
  if (!uid || !token) return false;
  try {
    const ok = await rpc<boolean>('two_step_use_device', { p_token: token });
    if (!ok) { forgetPhone(uid); return false; }
    await refreshSession();   // a fresh sign-in token, now with full access
    return true;
  } catch (e) { return false; }
}
// The script that puts the app's copy into the page's storage, before the page's own scripts run.
export function pageStoreScript(): string {
  const lines: string[] = [];
  Object.keys(pageStore).forEach((key) => {
    if (PAGE_KEYS.indexOf(key) < 0) return;
    const value = pageStore[key];
    if (key === DEVICE_KEY && value !== null) {
      lines.push(`(function () { var mine = {}, all = {}; try { mine = JSON.parse(${JSON.stringify(value)}) || {}; } catch (e) {} try { all = JSON.parse(localStorage.getItem(${JSON.stringify(key)}) || '{}') || {}; } catch (e) {}
    for (var k in mine) { if (mine[k]) all[k] = mine[k]; else delete all[k]; }
    localStorage.setItem(${JSON.stringify(key)}, JSON.stringify(all)); })();`);
    } else if (value === null) lines.push(`localStorage.removeItem(${JSON.stringify(key)});`);
    else lines.push(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(value)});`);
  });
  return lines.join('\n    ');
}
function tidy(value: unknown): Session | null {
  const s = value as Session | null;
  if (!s || typeof s !== 'object' || !s.access_token || !s.refresh_token) return null;
  return {
    access_token: String(s.access_token),
    refresh_token: String(s.refresh_token),
    expires_at: Number(s.expires_at) || 0,
    user_id: s.user_id ? String(s.user_id) : null
  };
}

let session: Session | null = null;
let refreshing: Promise<void> | null = null;
let sessionVersion = 0;
const watchers = new Set<(s: Session | null) => void>();

// Something to do while the old sign-in is still known as it is cleared (push.ts takes this phone's token off the account).
let signOutHook: ((old: Session) => void) | null = null;
export function onBeforeSignOut(fn: (old: Session) => void) { signOutHook = fn; }

export function currentSession(): Session | null { return session; }
export function onSessionChange(fn: (s: Session | null) => void): () => void {
  watchers.add(fn);
  return () => { watchers.delete(fn); };
}
function tell() { watchers.forEach((fn) => fn(session)); }

// Read the sign-in off the phone at start-up.
export async function loadStoredSession(): Promise<Session | null> {
  await loadPageStore();
  const text = await readStored();
  let parsed: unknown = null;
  try { parsed = text ? JSON.parse(text) : null; } catch (e) {}
  sessionVersion += 1;
  session = tidy(parsed);
  tell();
  return session;
}
// A sign-in the web page sent over, or a log out (null).
export function setSession(next: Session | null) {
  const before = session;
  sessionVersion += 1;
  refreshing = null;
  session = tidy(next);
  if (before && !session && signOutHook) { try { signOutHook(before); } catch (e) {} }
  writeStored(session ? JSON.stringify(session) : null);
  tell();
}
// What the sign-in looks like to the web page: the exact text it would have put in localStorage itself.
export function sessionForPage(): string | null {
  return session ? JSON.stringify(session) : null;
}
// Keeps the sign-in from an auth answer, like saveSession in docs/app.js.
function saveSession(body: any): Session {
  if (!body || !body.access_token) throw new Error('Sign-in did not work. Try again.');
  setSession({
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    expires_at: body.expires_at || Math.floor(Date.now() / 1000) + (body.expires_in || 3600),
    user_id: (body.user && body.user.id) || (session && session.user_id) || null
  });
  return session as Session;
}

/* ---------- talking to the database ---------- */
export async function authCall(path: string, body: unknown): Promise<any> {
  const res = await request(API_URL + '/auth/v1/' + path, {
    method: 'POST',
    headers: { apikey: API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) {}
  if (!res.ok) {
    const msg: string = (json && (json.msg || json.message || json.error_description)) || 'Sign-in did not work. Try again.';
    const code: string = (json && (json.error_code || json.error)) || '';
    // Supabase answers "captcha protection: request disallowed (...)" when the human check is missing, used or expired.
    const captcha = code === 'captcha_failed' || /captcha/i.test(msg);
    // Keep Supabase's reason in brackets (e.g. "invalid-input-secret" means the secret key in Supabase is wrong).
    const why = (msg.match(/\(([^)]*)\)\s*$/) || [])[1];
    const err: ApiError = new Error(captcha ? 'The "are you human" check didn\'t go through. Wait for it to finish, then try again.' + (why ? ' (' + why + ')' : '') : msg);
    err.status = res.status;
    err.code = captcha ? 'captcha_failed' : code;
    if (captcha) reportProblem('turnstile');
    else if (path.startsWith('token?grant_type=password')) reportProblem('login_failed');
    else if (path === 'signup') reportProblem('signup_failed');
    throw err;
  }
  return json;
}

// Tells Cruzy a problem happened, for the counts on the Admin website (App health, migration 0070). Only the kind is
// sent, never who or what. Works signed out. Never throws.
export function reportProblem(kind: 'crash' | 'login_failed' | 'signup_failed' | 'turnstile'): void {
  try {
    request(API_URL + '/rest/v1/rpc/app_problem', {
      method: 'POST', headers: { apikey: API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_kind: kind })
    }).catch(() => {});
  } catch (e) {}
}

function changedSession(): ApiError {
  return Object.assign(new Error('Your sign-in changed. Please try again.'), { signedOut: true });
}
export function refreshSession(): Promise<void> {
  if (refreshing) return refreshing;
  if (!session) return Promise.reject(changedSession());
  const version = sessionVersion;
  const token = session.refresh_token;
  const task = authCall('token?grant_type=refresh_token', { refresh_token: token })
    .then((body) => {
      if (version !== sessionVersion) throw changedSession();
      saveSession(body);
    }).catch((e: ApiError) => {
      if (version !== sessionVersion) throw changedSession();
      if (e.status === 400 || e.status === 401 || e.status === 403) setSession(null);
      throw e;
    });
  const pending = task.finally(() => { if (refreshing === pending) refreshing = null; });
  refreshing = pending;
  return pending;
}

// Calls a database function, exactly as the web app does: apikey plus the sign-in token, retried once after a refresh.
// Database messages still say "sesh"; people see "catch-up" (Sarah, 2026-12-02). Internal names stay sesh_*.
export function catchUpWords(m: string): string {
  return m.replace(/\bSesh Map\b/g, 'Catch-up map').replace(/\bSeshes\b/g, 'Catch-ups').replace(/\bseshes\b/g, 'catch-ups')
    .replace(/\bSesh\b/g, 'Catch-up').replace(/\bsesh\b/g, 'catch-up');
}

export async function rpc<T = any>(fn: string, args?: Record<string, unknown>, retried?: boolean): Promise<T> {
  if (session && session.expires_at - Date.now() / 1000 < 60) await refreshSession();
  if (!session) {
    const gone: ApiError = new Error('You have been signed out.');
    gone.signedOut = true;
    throw gone;
  }
  const owner = session.user_id;
  const res = await request(API_URL + '/rest/v1/rpc/' + fn, {
    method: 'POST',
    headers: { apikey: API_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify(args || {})
  });
  // Only a different account (or a sign-out) counts; a routine token renewal keeps the same account.
  if (!session || session.user_id !== owner) throw changedSession();
  if (res.status === 401 && !retried) {
    await refreshSession();
    return rpc<T>(fn, args, true);
  }
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) {}
  if (!res.ok && json && json.code === 'PGRST202') {
    // The database is missing a function this app calls: an update in supabase/ has not been run yet.
    const old: ApiError = new Error('Cruzy is being updated. Try again soon.');
    old.missing = true;
    throw old;
  }
  if (!res.ok) throw Object.assign(new Error(catchUpWords((json && json.message) || 'Something went wrong. Try again.')), { status: res.status, code: json?.code });
  return json as T;
}

// Your name on your page (profiles.name). Anyone may change only their own name (profiles_update policy, 0001/0002);
// the word filter (0071) can still refuse it, and that message is shown as it comes.
export async function setMyName(name: string): Promise<void> {
  if (session && session.expires_at - Date.now() / 1000 < 60) await refreshSession();
  if (!session) throw new Error('You have been signed out.');
  const res = await request(API_URL + '/rest/v1/profiles?id=eq.' + encodeURIComponent(session.user_id || ''), {
    method: 'PATCH',
    headers: { apikey: API_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ name })
  });
  if (!res.ok) {
    let json: any = null;
    try { json = await res.json(); } catch (e) {}
    throw new Error((json && json.message) || 'Your name could not be saved. Try again.');
  }
}

// Login codes are emailed by the email-code Edge Function, which holds the email service key (emailCode in docs/app.js).
export async function emailCode(action: string, extra?: Record<string, unknown>): Promise<{ sent?: boolean; hint?: string }> {
  if (session && session.expires_at - Date.now() / 1000 < 60) await refreshSession();
  if (!session) throw new Error('You have been signed out.');
  const res = await request(API_URL + '/functions/v1/email-code', {
    method: 'POST',
    headers: { apikey: API_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...(extra || {}) })
  });
  let json: any = null;
  try { json = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error((json && json.message) || 'The email could not be sent. Try again soon.');
  return json || {};
}

/* ---------- signing up and logging in (signInAnonymously, signInWithPassword and emailLoginName in docs/app.js) ---------- */
// A new sign-up starts as an anonymous sign-in (checked by the human check); save_account then gives it a username and password.
export function signInAnonymously(captchaToken: string): Promise<Session> {
  return authCall('signup', { data: {}, gotrue_meta_security: captchaToken ? { captcha_token: captchaToken } : {} }).then(saveSession);
}
// Supabase Auth logs in with an email, so the username becomes an address at a domain that can never receive mail
// (see supabase/migrations/0008_username_login.sql). No real email is used.
function loginEmail(username: string): string { return String(username || '').trim().toLowerCase() + '@users.seshon.invalid'; }
// Speed limit on log-ins (migration 0073): the database checks the password first, so 5 wrong tries lock that
// username for 15 minutes. Before 0073 is run (404) or if the check can't be reached, the log-in goes ahead as before.
async function loginGate(username: string, password: string): Promise<void> {
  let r: any = null;
  try {
    const res = await request(API_URL + '/rest/v1/rpc/login_gate', {
      method: 'POST',
      headers: { apikey: API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_username: username, p_password: password })
    });
    if (res.ok) r = await res.json();
  } catch (e) {}
  if (r && r.locked) throw new Error('Too many wrong passwords. Try again in ' + r.minutes + ' minute' + (r.minutes === 1 ? '' : 's') + ', or reset your password.');
  if (r && r.wrong) throw new Error("That username and password don't match." + (r.left <= 2 ? ' ' + r.left + (r.left === 1 ? ' try' : ' tries') + ' left before a 15 minute wait.' : ''));
}
export async function signInWithPassword(username: string, password: string, captchaToken: string): Promise<Session> {
  await loginGate(username, password);
  return authCall('token?grant_type=password', {
    email: loginEmail(username), password,
    gotrue_meta_security: captchaToken ? { captcha_token: captchaToken } : {}
  }).then(saveSession, (e: ApiError) => {
    // Only a wrong username or password is reported as one; a failed human check says so instead.
    if (e.code === 'invalid_credentials' || e.code === 'invalid_grant' || /invalid login credentials/i.test(e.message)) throw new Error("That username and password don't match.");
    throw e;
  });
}
// Logging in with the confirmed email instead (migration 0028): the database gives back the username behind the
// email, but only to someone with the right password, so it never shows whether an email has an account.
export async function emailLoginName(email: string, password: string): Promise<string> {
  const res = await request(API_URL + '/rest/v1/rpc/email_login_name', {
    method: 'POST',
    headers: { apikey: API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_email: email, p_password: password })
  });
  let r: any = null;
  try { r = await res.json(); } catch (e) {}
  if (res.status === 404) throw new Error("Logging in with your email isn't switched on yet. Use your username for now.");
  if (!res.ok || !r || !r.ok) throw new Error((r && r.message) || "That didn't work. Try again.");
  return r.username;
}

// The age check runs in a Supabase Edge Function, which holds the provider's keys (ageCheckCall in docs/app.js).
export async function ageCheckCall(action: string, extra?: Record<string, unknown>): Promise<any> {
  if (session && session.expires_at - Date.now() / 1000 < 60) await refreshSession();
  if (!session) {
    const gone: ApiError = new Error('You have been signed out.');
    gone.signedOut = true;
    throw gone;
  }
  const res = await request(API_URL + '/functions/v1/age-check', {
    method: 'POST',
    headers: { apikey: API_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...(extra || {}) })
  });
  let json: any = null;
  try { json = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error((json && json.message) || 'The age check is not working right now. Try again soon.');
  return json;
}

/* ---------- Continue with Google (migration 0076) ---------- */
// What a sign-in token says about itself (who, how they signed in, Google's name). Only read here, never trusted by the server.
export function jwtClaims(token: string | null | undefined): any {
  try {
    let b = String(token || '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b.length % 4) b += '=';
    return JSON.parse(encodeUTF8(decodeBase64(b)));
  } catch (e) { return {}; }
}
export function isGoogleSession(): boolean {
  const a = session ? (jwtClaims(session.access_token).app_metadata || {}) : {};
  return a.provider === 'google' || (Array.isArray(a.providers) && a.providers.indexOf('google') >= 0);
}
// Google's page opens in the phone's browser, then Supabase sends it back to the app as seshhon://auth#access_token=...
// (Supabase > Authentication > URL Configuration must allow seshhon://auth).
export const GOOGLE_RETURN = 'seshhon://auth';
export function googleSignInUrl(): string {
  return API_URL + '/auth/v1/authorize?provider=google&redirect_to=' + encodeURIComponent(GOOGLE_RETURN);
}
// A link back from Google: keeps the sign-in and says so (true), says what went wrong (a message), or null if the
// link isn't one. Each link only counts once, so an old one can't sign someone back in after they log out.
const usedLinks = new Set<string>();
export function sessionFromLink(url: string | null): true | string | null {
  if (!url || url.indexOf(GOOGLE_RETURN) !== 0 || usedLinks.has(url)) return null;
  usedLinks.add(url);
  const hash = url.split('#')[1] || url.split('?')[1] || '';
  const p: Record<string, string> = {};
  hash.split('&').forEach((kv) => { const i = kv.indexOf('='); if (i > 0) { try { p[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' ')); } catch (e) {} } });
  if (!p.access_token || !p.refresh_token) return "Google sign-in didn't work" + (p.error_description ? ': ' + p.error_description : '.') + ' Try again.';
  setSession({
    access_token: p.access_token, refresh_token: p.refresh_token,
    expires_at: Number(p.expires_at) || Math.floor(Date.now() / 1000) + (Number(p.expires_in) || 3600),
    user_id: jwtClaims(p.access_token).sub || null
  });
  return true;
}
