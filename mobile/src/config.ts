import Constants from 'expo-constants';
import { Platform } from 'react-native';
// Where the phone app finds its database. The same public values as docs/config.js: the project address and the
// public ("anon" / "publishable") key are meant to be public — the database rules decide what each person can
// see. NEVER put a secret / service_role key or the database password in this file.
// EXPO_PUBLIC_API_URL / EXPO_PUBLIC_API_KEY point the app at a local test database instead (tools/live).
export const API_URL = String(process.env.EXPO_PUBLIC_API_URL || 'https://xfwrhetohauzhqqhkibm.supabase.co').replace(/\/+$/, '');
export const API_KEY = String(process.env.EXPO_PUBLIC_API_KEY || 'sb_publishable_hv2mIG5TfKBI-iXURTd9WQ_FFHRnj-Y');
export const POLL_MS = Number(process.env.EXPO_PUBLIC_POLL_MS) || 5000;   // how often Home asks the database again
export const CHAT_POLL_MS = Number(process.env.EXPO_PUBLIC_CHAT_POLL_MS) || 2500;   // how often an open sesh chat asks for new messages
// Where the map starts and distances are measured from until the phone says where you are: the CBD of the capital in
// the phone's own time zone (Cruzy is for all of Australia), worked out on the phone. Perth when the zone isn't Australian.
const CAPITALS: Record<string, [number, number]> = {
  Perth: [-31.9523, 115.8613], Sydney: [-33.8688, 151.2093], Melbourne: [-37.8136, 144.9631], Brisbane: [-27.4698, 153.0251],
  Adelaide: [-34.9285, 138.6007], Hobart: [-42.8821, 147.3272], Darwin: [-12.4634, 130.8456], Canberra: [-35.2809, 149.13]
};
const ZONE_CITY: Record<string, string> = {
  Sydney: 'Sydney', NSW: 'Sydney', ACT: 'Canberra', Canberra: 'Canberra', Melbourne: 'Melbourne', Victoria: 'Melbourne', Brisbane: 'Brisbane',
  Queensland: 'Brisbane', Lindeman: 'Brisbane', Adelaide: 'Adelaide', South: 'Adelaide', Broken_Hill: 'Adelaide', Hobart: 'Hobart',
  Tasmania: 'Hobart', Currie: 'Hobart', Darwin: 'Darwin', North: 'Darwin', Perth: 'Perth', West: 'Perth', Eucla: 'Perth'
};
function homeCentre(): [number, number] {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    const m = /^Australia\/(.+)$/.exec(zone);
    if (m && ZONE_CITY[m[1]]) return CAPITALS[ZONE_CITY[m[1]]];
  } catch (e) { /* no time zone: Perth */ }
  return CAPITALS.Perth;
}
export const MAP_CENTRE: [number, number] = homeCentre();
// The time zone at a spot in Australia, near enough for opening hours (state lines, roughly). NSW, VIC, TAS and the
// ACT share one clock (Australia/Sydney), so only WA, NT, SA and QLD need their own.
export function zoneAt(at: [number, number] | null | undefined): string {
  if (!at) return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Australia/Sydney';
  const [lat, lng] = at;
  if (lng < 129) return 'Australia/Perth';
  if (lng < 138) return lat > -26 ? 'Australia/Darwin' : 'Australia/Adelaide';
  if (lng < 141) return lat > -26 ? 'Australia/Brisbane' : 'Australia/Adelaide';
  return lat > (lng < 150 ? -29 : -28.2) ? 'Australia/Brisbane' : 'Australia/Sydney';
}
// How far ahead a sesh can be planned: a year (plan_sesh, migration 0043).
export const PLAN_AHEAD_DAYS = 365;
export const RADIUS_KM = 10;   // the phone app's default "How far": venues within 10 km of you
// Whether the Map tab is the native Google map. Android: only when the build was given a Google Maps key
// (GOOGLE_MAPS_ANDROID_KEY, see app.config.js, which sets extra.nativeMap); without one the Map tab stays the packed
// web map. The browser test build (tools/live) sets EXPO_PUBLIC_NATIVE_MAP=1 to try the screen with a stand-in map.
// iOS keeps the packed web map for now (no Google Maps iOS key; Apple Maps vs Google Maps is Sarah's pick later).
export const NATIVE_MAP: boolean = Platform.OS === 'android' ? !!(Constants.expoConfig?.extra as { nativeMap?: boolean } | undefined)?.nativeMap
  : Platform.OS === 'web' ? process.env.EXPO_PUBLIC_NATIVE_MAP === '1' : false;
// The Cloudflare Turnstile site key (public) for the "are you human" check on sign-up and login, as captchaSiteKey in docs/config.js.
export const CAPTCHA_SITE_KEY = String(process.env.EXPO_PUBLIC_CAPTCHA_SITE_KEY !== undefined ? process.env.EXPO_PUBLIC_CAPTCHA_SITE_KEY : '0x4AAAAAAFNfIIGCx_1GPNVc');
// The website build (scripts/build-site.mjs, served at cruzy.au/app/): the same screens in a browser. Signing in, sign-up
// and log out happen on cruzy.au's own login page, which also has the venue and staff log-ins.
export const SITE: boolean = Platform.OS === 'web' && process.env.EXPO_PUBLIC_SITE === '1';
