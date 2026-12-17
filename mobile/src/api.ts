// What the database sends back, and the handful of calls the native Home screen makes.
// The shapes match api_state() in supabase/update.sql, which is what docs/app.js reads.
import { rpc } from './session';

export type Colour = 'on' | 'thinking' | 'off';

export type Me = { id: string; name: string; invite_code: string; colour: Colour; expires_at: string | null };
export type Friend = { friendship: string; id: string; name: string; colour: Colour; since: string | null };
export type Request = { friendship: string; name: string };
export type Member = { id: string; name: string };
export type Vote = { user_id: string; venue_id: string; voted_at: string };
// The private pres address (migration 0025). address is left out until 4 hours before, except for the host.
export type Pres = { address?: string | null; at?: string | null; shows_at: string };
export type Sesh = {
  id: string;
  am_member: boolean;
  mine?: boolean;
  creator_name?: string;
  private?: boolean;
  planned?: boolean;
  starts_at?: string | null;
  locked_venue?: string | null;
  pres?: Pres | null;
  invited?: string[] | null;
  members: Member[];
  votes: Vote[];
};
// A sesh chat message, as get_messages() sends it.
export type Message = { id: string; sender: string; name: string; body: string; at: string;
  reactions?: Record<string, number>; my_reaction?: string | null };   // reactions: 0046
// One stop of the Sesh Map (pub crawl), as sesh_crawl() sends it.
export type CrawlStop = { venue_id: string; position: number; done: boolean; mine: boolean; at?: string | null };   // at: a rough time (0058)
// A venue, as api_venues() sends it.
export type Venue = { id: string; name: string; kind?: string | null; closes?: string | null; hours?: string | null; is_example?: boolean; average?: number | string | null; ratings?: number; my_stars?: number; my_tags?: string[];
  // The venue's own listing bits (0085); About, links and pictures load when a pin is tapped (listing.ts).
  tags?: string[]; price?: number | null; accent?: string | null; listed?: boolean;
  verified?: boolean; offers?: number; featured?: boolean;
  // Where it is (api_venues_in and api_venues_by_id, migration 0088; older lists use venue_pins).
  lat?: number | null; lng?: number | null };
// Busy and trending venues for the map (api_buzz, migration 0020): counts only, never who. busy is 0 to 3.
export type Buzz = { id: string; busy: number; trending: boolean };

// Someone you blocked (blocked_list), shown on the You page so you can unblock them.
export type Blocked = { id: string; name: string };

export type State = {
  now: string;
  me: Me | null;
  friends: Friend[];
  requests_in: Request[];
  requests_out: Request[];
  seshes: Sesh[];
  blocked: Blocked[];
};

// Every list a screen reads is always a list, even if the database leaves one out (an update not run yet),
// so one missing piece can't stop the screen. Same idea as tidyState in docs/app.js.
function tidy(data: any): State {
  const out: State = {
    now: (data && data.now) || new Date().toISOString(),
    me: (data && data.me) || null,
    friends: [],
    requests_in: [],
    requests_out: [],
    seshes: [],
    blocked: []
  };
  (['friends', 'requests_in', 'requests_out', 'seshes', 'blocked'] as const).forEach((k) => {
    if (data && Array.isArray(data[k])) (out as any)[k] = data[k];
  });
  out.seshes.forEach((s) => {
    if (!Array.isArray(s.members)) s.members = [];
    if (!Array.isArray(s.votes)) s.votes = [];
  });
  return out;
}

export function loadState(): Promise<State> {
  return rpc('api_state').then(tidy);
}

export function addFriendByUsername(username: string): Promise<{ ok: boolean; message?: string; state?: string; name?: string }> {
  return rpc('request_friend_by_username', { p_username: username });
}

// Friends' photos, when they added one and you're allowed to see it: { user id: picture address }.
// null when the read failed (say a weak signal), so the photos already on screen are kept, not wiped.
export function friendPhotos(): Promise<Record<string, string> | null> {
  return rpc('friend_photos').then((p: any) => (p && typeof p === 'object' ? p : {}), () => null);
}

// Your username, shown in the "add your friends" card. An older database has no such function.
export function myAccount(): Promise<{ username?: string } | null> {
  return rpc('my_account').then((a: any) => a || null, () => null);
}

// The three things that have to be settled before the native screens can be shown: the email login code, the
// 18+ age check and what kind of account this is (venue accounts are for cruzy.au on a computer).
export type Gates = { twoStep: boolean; ageCheck: boolean; role: string };
export async function loadGates(): Promise<Gates> {
  const step = await rpc('two_step_state');
  if (!step || typeof step.needed !== 'boolean') throw new Error('Could not check your sign-in. Try again.');
  // Full-access reads wait until the login code has been verified.
  if (step.needed) return { twoStep: true, ageCheck: false, role: 'user' };
  const role = await rpc('my_role');
  if (!role || typeof role.role !== 'string') throw new Error('Could not check your account. Try again.');
  // Venue accounts are desktop only. Cruzy staff (admin) use the phone app like anyone else; Admin is on the website.
  if (role.role === 'venue') return { twoStep: false, ageCheck: false, role: role.role };
  const age = await loadAge();
  return { twoStep: false, ageCheck: !!(age.required && !age.passed), role: role.role };
}
// Whether this person still needs the age check. Missing or failed checks must not grant access.
export type Age = { required: boolean; passed?: boolean; pending?: boolean; provider?: string; tries_left?: number; blocked?: boolean };
export function loadAge(): Promise<Age> {
  return rpc('age_check_state').then((a: any) => { if (!a || typeof a.required !== 'boolean') throw new Error('Could not check your age verification. Try again.'); return a; });
}

/* ---------- the Sesh tab ---------- */
// The chat of a sesh you're in: up to the last 200 messages, oldest first, without anyone blocked either way.
export function getMessages(sesh: string): Promise<Message[]> {
  return rpc('get_messages', { p_sesh: sesh }).then((l: any) => (Array.isArray(l) ? l : []));
}
export function sendMessage(sesh: string, body: string): Promise<unknown> {
  return rpc('send_message', { p_sesh: sesh, p_body: body });
}
export function reportMessage(message: string): Promise<unknown> {
  return rpc('report_message', { p_message: message, p_reason: '' });
}
// Report a person (from their profile or a friend chat). Friend chats are locked on the phones, so `details` is
// what the reporter's own phone chose to attach: their last few messages. Needs 0067.
export const REPORT_REASONS = ['Bullying or harassment', 'Threats or violence', 'Unwanted sexual messages', 'Might be under 18', 'Fake account or scam', 'Something else'];
export function reportUser(user: string, reason: string, details: string): Promise<unknown> {
  return rpc('report_user', { p_user: user, p_reason: reason, p_details: details });
}
// The Sesh Map's stops in order. 'missing' (an older database without it) is passed on so the tab can hide it.
export function seshCrawl(sesh: string): Promise<CrawlStop[]> {
  return rpc('sesh_crawl', { p_sesh: sesh }).then((l: any) => (Array.isArray(l) ? l : []));
}
// A Cruzy crawl's stops, added in order once its sesh exists (crawl_add, migration 0027). Sends back the
// stops as they end up; stops already on the sesh are skipped rather than stopping the rest.
export async function addCrawlStops(sesh: string, venues: string[]): Promise<CrawlStop[]> {
  let list: CrawlStop[] = [];
  for (const venue of venues) {
    try {
      const got = await rpc('crawl_add', { p_sesh: sesh, p_venue: venue });
      if (Array.isArray(got)) list = got;
    } catch (e: any) {
      if (!/already on the (Sesh|Catch-up) map/i.test(String(e && e.message))) throw e;
    }
  }
  return list.length ? list : seshCrawl(sesh);
}
// Meet in the middle (migration 0037): how many in the sesh have shared where they are, whether you have, and
// the venues fairest for everyone once 2 or more have. Venues only, never anyone's position or distance.
export type Meet = { shared: number; mine: boolean; venues: string[] };
const meetOf = (x: any): Meet => ({ shared: Number(x && x.shared) || 0, mine: !!(x && x.mine), venues: x && Array.isArray(x.venues) ? x.venues : [] });
export function meetVenues(sesh: string): Promise<Meet> {
  return rpc('meet_venues', { p_sesh: sesh }).then(meetOf);
}
export function meetShare(sesh: string, at: [number, number]): Promise<Meet> {
  return rpc('meet_share', { p_sesh: sesh, p_lat: at[0], p_lng: at[1] }).then(meetOf);
}
export function meetStop(sesh: string): Promise<Meet> {
  return rpc('meet_stop', { p_sesh: sesh }).then(meetOf);
}
// Every venue (api_venues) and where each one is (venue_pins). Fetched on their own, like the web app does.
export function loadVenues(): Promise<Venue[]> {
  return rpc('api_venues').then((l: any) => (Array.isArray(l) ? l : []));
}
// Venues in up to 9 areas (half-degree squares, venues.ts areasAround), with where each one is (migration 0088).
export function loadVenuesIn(areas: string[]): Promise<Venue[]> {
  return rpc('api_venues_in', { p_areas: areas }).then((l: any) => (Array.isArray(l) ? l : []));
}
// Particular venues by id, wherever they are (a catch-up's pick in another city).
export function loadVenuesById(ids: string[]): Promise<Venue[]> {
  return rpc('api_venues_by_id', { p_ids: ids }).then((l: any) => (Array.isArray(l) ? l : []));
}
export function loadPins(): Promise<Record<string, [number, number]>> {
  return rpc('venue_pins').then((l: any) => {
    const pins: Record<string, [number, number]> = {};
    (Array.isArray(l) ? l : []).forEach((p: any) => { pins[p.id] = [Number(p.lat), Number(p.lng)]; });
    return pins;
  });
}

/* ---------- the You page ---------- */
// Each of these is 'off' when the database is older than the feature, and the You page then leaves it out,
// as loadAccount, loadSafety and loadRole in docs/app.js do.
export type Account = { username: string; email?: string | null; pending_email?: string | null; app?: boolean };
export type Safety = { gender: string | null; women_only: boolean };
export type Claim = { status: string; venue_name: string; note?: string | null };
export type Role = { role: string; claim?: Claim | null };
export function loadAccount(): Promise<Account | null | 'off'> {
  return rpc('my_account').then((a: any) => a || null, () => 'off' as const);
}
export function loadSafety(): Promise<Safety | 'off'> {
  return rpc('my_safety').then((sf: any) => sf || { gender: null, women_only: false }, () => 'off' as const);
}
export function loadRole(): Promise<Role | 'off'> {
  return rpc('my_role').then((r: any) => r || { role: 'user' }, () => 'off' as const);
}
// Whether login codes by email are switched on in this database (emailsOn in docs/app.js).
export function loadEmailsOn(): Promise<boolean> {
  return rpc('two_step_state').then(() => true, () => false);
}

/* ---------- crews, besties and free time (migration 0031) ---------- */
export type Share = 'off' | 'week' | 'exact';
export type Suggest = 'off' | 'weekly' | 'enough';
export type ShareSettings = { share: Share; hangouts: string[]; suggest: Suggest; min: number; quiet: number[] };
export type CrewMember = { id: string; name: string; state: 'member' | 'invited'; week: boolean | null };
export type Crew = { id: string; name: string; mine: boolean; state: 'member' | 'invited'; invited_by: string; settings: ShareSettings; members: CrewMember[] };
// state: 'accepted', 'out' (I asked, waiting) or 'in' (they asked me).
export type Bestie = { id: string; name: string; state: 'accepted' | 'out' | 'in'; settings: ShareSettings; week: boolean | null };
export type CrewsState = { today: string; besties: Bestie[]; crews: Crew[] };
export type FreeTime = { today: string; days: { day: string; free: string[] }[]; pattern: string[] };
// A suggestion card: enough of a crew (or a bestie and me) are free in the same slot.
export type CatchUp = { kind: 'crew' | 'bestie'; target: string; label: string; day: string; part: string; free: number; of: number; hangouts: string[]; names: string[] };

const NO_SETTINGS: ShareSettings = { share: 'off', hangouts: [], suggest: 'off', min: 3, quiet: [] };
function tidySettings(s: any): ShareSettings {
  return { ...NO_SETTINGS, ...(s && typeof s === 'object' ? s : {}), hangouts: Array.isArray(s && s.hangouts) ? s.hangouts : [], quiet: Array.isArray(s && s.quiet) ? s.quiet : [] };
}
// 'off' when the database is older than the feature (migration 0031 not run yet): the screens then say so.
export function loadCrews(): Promise<CrewsState | 'off'> {
  return rpc('crews_state').then((d: any) => ({
    today: (d && d.today) || '',
    besties: ((d && d.besties) || []).map((b: Bestie) => ({ ...b, settings: tidySettings(b.settings) })),
    crews: ((d && d.crews) || []).map((c: Crew) => ({ ...c, settings: tidySettings(c.settings), members: Array.isArray(c.members) ? c.members : [] }))
  }), () => 'off' as const);
}
export function loadFreeTime(): Promise<FreeTime | null> {
  return rpc('my_free_time').then((d: any) => (d && Array.isArray(d.days) ? { today: d.today, days: d.days, pattern: Array.isArray(d.pattern) ? d.pattern : [] } : null), () => null);
}
export function loadCatchUps(): Promise<CatchUp[]> {
  return rpc('catch_up_suggestions').then((l: any) => (Array.isArray(l) ? l : []), () => []);
}

/* ---------- notifications (migration 0035) ---------- */
export type PushKind = { kind: string; label: string; hint: string; on: boolean };
export type PushSettings = { registered: boolean; kinds: PushKind[] };
// 'off' when the database is older than the feature: the You page then leaves the Notifications section out.
export function loadPushSettings(): Promise<PushSettings | 'off'> {
  return rpc('my_push_settings').then((d: any) => ({ registered: !!(d && d.registered), kinds: d && Array.isArray(d.kinds) ? d.kinds : [] }), () => 'off' as const);
}
export function setPushSetting(kind: string, on: boolean): Promise<PushSettings> {
  return rpc('set_push_setting', { p_kind: kind, p_enabled: on }).then((d: any) => ({ registered: !!(d && d.registered), kinds: d && Array.isArray(d.kinds) ? d.kinds : [] }));
}

/* ---------- go green quietly (migration 0096) ---------- */
// Whether going green pings friends who asked to hear it. 'off' when the database is older than the feature.
export function loadGreenAlert(): Promise<boolean | 'off'> {
  return rpc('my_green_alert').then((on: any) => on !== false, () => 'off' as const);
}
export function setGreenAlert(on: boolean): Promise<boolean> {
  return rpc('set_green_alert', { p_on: on }).then((r: any) => r !== false);
}

/* ---------- the Map tab ---------- */
// Which venues are busy tonight or trending (api_buzz). An older database without it just means no glows.
export function loadBuzz(): Promise<Record<string, Buzz>> {
  return rpc('api_buzz').then((l: any) => {
    const out: Record<string, Buzz> = {};
    (Array.isArray(l) ? l : []).forEach((b: Buzz) => { out[b.id] = b; });
    return out;
  }, () => ({}));
}
