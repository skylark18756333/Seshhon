// Cruzy phone app. Signing up, logging in (with its email code and the 18+ check), Home, Sesh and You are native
// screens; the map, venues and events tabs are the web app in docs/, packed into the app by scripts/bundle-web.mjs,
// so they open on their own without loading the website. Only the "are you human" check and the age check
// provider's page are web pages on the sign-up and login screens. Both halves talk to the same database over the internet.
// The app owns the sign-in: it keeps it in the phone's secure storage and hands it to the packed page, which
// is shown as if it were at cruzy.au, so logins, the human check and invite links work as on the web.
// The shell adds what a web page can't do well on a phone: the native share sheet, the Android back
// button, opening outside links in the browser, invite links, and a proper screen when there is no signal.
import Constants from 'expo-constants';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import * as Updates from 'expo-updates';
import React, { memo, useCallback, useDeferredValue, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Linking, Platform, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { CrashGuard } from './src/CrashGuard';
import { runBack } from './src/back';
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import type { Colour } from './src/api';
import MapTab from './src/MapTab';
// Memoised so a status change (the Home switch or the logo lights) doesn't hold up the tap by redrawing the whole
// map and its pin pools first (Sarah 2026-12-15: switch and top lights laggy). See mapF below.
const MapTabMemo = memo(MapTab);
import { NATIVE_MAP, SITE } from './src/config';
import { MapGuard } from './src/MapGuard';
import AgeCheck from './src/AgeCheck';
import Auth, { type AuthDone, type AuthStart } from './src/Auth';
import Crews from './src/Crews';
import { onPlannerOpens } from './src/plans';
import { FriendProfileHost } from './src/FriendProfile';
import Friends from './src/Friends';
import BumpSheet, { type BumpMatch } from './src/BumpSheet';
import Messages, { chatWith } from './src/Messages';
import { chatWithCrew, onCrewChatWanted } from './src/CrewChat';
import { Glow, Toast } from './src/Parts';
import { askAfterTour, registerPushToken, watchNotificationTaps } from './src/push';
import Sesh from './src/Sesh';
import { Shown } from './src/Shown';
import Swipe from './src/Swipe';
import Tabs from './src/Tabs';
import { AskHost } from './src/Ask';
import EventsTab from './src/EventsTab';
import VenuePage from './src/VenuePage';
import Tour, { Thanks } from './src/Tour';
import { onGuideDone, startGuide } from './src/tips';
import { TipHost } from './src/Tip';
import { WhatsNewHost } from './src/WhatsNew';
import TwoStep from './src/TwoStep';
import You from './src/You';
import { BRAND_PLUM, C, F, currentLook, fade, first, themed, useLook } from './src/theme';
import { LinearGradient } from 'expo-linear-gradient';
import { useFrendzy } from './src/useFrendzy';
import { thud, watchKnock, watchShortcuts } from './src/extras';
import { SESSION_KEY, clearTour, currentSession, loadStoredSession, onSessionChange, pageStoreScript, pageStored, pendingInvite, rpc, sessionForPage, setPendingInvite, setSession, tourPending, type ApiError, type Session } from './src/session';
import APP_HTML from './web/app-html.generated';

const WEB_URL: string = (Constants.expoConfig?.extra?.webUrl as string) || 'https://cruzy.au/';
const WEB_ORIGIN = new URL(WEB_URL).origin;
const WEB_PATH = new URL(WEB_URL).pathname;
const AGE_CHECK_HOSTS = ['https://verify.didit.me/', 'https://age.yoti.com'];

// Runs in the page before its own script: the page's "share" button uses the phone's share sheet, the page
// starts on the tab the app asked for, and it starts signed in as whoever the app is signed in as.
const PAGE_TABS = ['home', 'sesh', 'map', 'venues', 'events', 'you'];
const BASE_TABS = ['home', 'sesh', 'you', 'crews', 'messages', 'friends', 'events', 'venue'];   // 'venue' is the native venue page (VenuePage)
   // 'events' is the native Events screen (EventsTab), themed by You > Look   // the tabs with a native screen ('crews' is opened from You or Home, and shows You in the tab bar)
// venue: open the page on that venue's page (from the native Sesh tab); closing it goes back to the Sesh tab.
// admin: the Admin portal (Cruzy staff only). The page then shows its Admin sections; the database decides who is
// staff (private.roles), so anyone else just gets the normal page and every admin call is refused.
function bridge(tab: string | null, venue: string | null, admin?: boolean): string {
  const saved = sessionForPage();
  const want = admin ? 'admin' : venue ? 'sesh' : tab && PAGE_TABS.indexOf(tab) >= 0 ? tab : 'home';
  return `
(function () {
  window.SESHHON_NATIVE = ${JSON.stringify(Platform.OS)};
  window.SESHHON_TAB = ${JSON.stringify(want)};${admin ? `
  window.SESHHON_ADMIN = true;
  window.SESHHON_LOOK = ${JSON.stringify(currentLook())};` : ''}${venue ? `
  window.SESHHON_VENUE = ${JSON.stringify(venue)};` : ''}
  // The app is where the sign-in lives, so the page is given it before the page looks for one of its own.
  try {
    ${saved
      ? `localStorage.setItem(${JSON.stringify(SESSION_KEY)}, ${JSON.stringify(saved)});`
      : `localStorage.removeItem(${JSON.stringify(SESSION_KEY)});`}
  } catch (e) {}
  // The other things the native screens changed in the page's storage (remembered phone, last username, tour).
  try {
    ${pageStoreScript()}
  } catch (e) {}
  // Inside the app the app draws the status glow behind the status bar, so the page's own background is clear.
  // The page's header bar is clear too, and the app already keeps the page below the status bar: otherwise the
  // header's dark see-through strip cuts a hard line across the glow (seen on Events).
  document.addEventListener('DOMContentLoaded', function () {
    var st = document.createElement('style');
    st.textContent = 'html,body{background:transparent !important}body{padding-top:0 !important}'
      + '.top{position:relative !important;background:transparent !important;-webkit-backdrop-filter:none !important;backdrop-filter:none !important}';
    document.head.appendChild(st);
  });
  navigator.share = function (data) {
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'share', data: data || {} }));
    return Promise.resolve();
  };
})();
true;
`;
}
// While the app's own tab bar is on screen, the page's tab bar would be a second one, so it is hidden.
const HIDE_PAGE_TABS = "(function () { var n = document.getElementById('tabs'); if (n) n.style.display = 'none'; })(); true;";

// seshhon://invite/ABC123, seshhon://?invite=ABC123 or a web invite link all open the app on that invite.
function inviteFrom(url: string | null): string | null {
  if (!url) return null;
  const query = url.match(/[?&]invite=([A-Za-z0-9_-]{1,16})/);
  if (query) return query[1];
  const path = url.match(/^seshhon:\/\/invite\/([A-Za-z0-9_-]{1,16})/);
  return path ? path[1] : null;
}

// The screen's base: the background colour over the whole phone, the status glow (native tabs only) drawn from the
// very top edge, and the content kept clear of the status bar, notch and home bar. The glow is outside the padded
// area on purpose, so it reaches behind the status bar.
// edge: the screen runs from the very top to the very bottom (the Map tab's map); it keeps clear of the phone's own
// bars itself.
// under: the bottom runs right to the phone's edge, behind the floating dock (every tab of the main app).
function Layer({ glow, edge, under, children }: { glow?: Colour; edge?: boolean; under?: boolean; children: React.ReactNode }) {
  const inset = useSafeAreaInsets();
  return (
    <View style={styles.root}>
      {glow ? <Glow colour={glow} /> : null}
      <View style={[styles.fill, styles.clear, { paddingTop: edge ? 0 : inset.top, paddingBottom: edge || under ? 0 : inset.bottom, paddingLeft: inset.left, paddingRight: inset.right }]}>
        {children}
      </View>
    </View>
  );
}

function Shell() {
  const web = useRef<WebView>(null);
  const inset = useSafeAreaInsets();
  // The address the packed page pretends to be at (cruzy.au, plus ?invite=... when opened from an invite).
  const [page, setPage] = useState<string | null>(null);
  const [opens, setOpens] = useState(0);
  // Once a web tab has been opened its page stays loaded (hidden) so going back to it is instant instead of a reload.
  const [webLive, setWebLive] = useState(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const [failed, setFailed] = useState(false);
  // The sign-in, read off the phone at start-up: undefined while it is being read, null when nobody is signed in.
  const [session, setLocalSession] = useState<Session | null | undefined>(undefined);
  // True while the native sign-up or login screens are in the middle of something that needs a sign-in to exist
  // (the age check, the email code): they keep the screen until they say they are done, so
  // those steps are never cut short by the native Home.
  const [authOwns, setAuthOwns] = useState(false);
  // Which sign-in screen opens first, and a line for it to show (after a log out or a deleted account).
  const [authStart, setAuthStart] = useState<AuthStart>('login');
  // The walkthrough, shown over Home after sign-up until it is finished or skipped.
  const [tour, setTour] = useState(false);
  const [thanks, setThanks] = useState(false);   // after the sign-up tour: thanks, then add friends
  useEffect(() => { onGuideDone(() => setThanks(true)); return () => onGuideDone(null); }, []);
  const [inviteTick, setInviteTick] = useState(0);
  // Which tab is open. 'home' and 'sesh' are native screens; anything else is the packed page, shown on that
  // tab. 'venue' is the packed page showing one venue, opened from the native Sesh tab.
  const [tab, setTab] = useState('home');
  const [adminOpen, setAdminOpen] = useState(false);   // the Admin portal over the app (Cruzy staff only)
  // Staff: the Admin portal loads quietly in the background a few seconds after the app is up, and stays loaded,
  // so tapping Admin opens it straight away (Sarah, 2026-12-17: no waiting on a loading screen).
  const [adminReady, setAdminReady] = useState(false);
  const [venue, setVenue] = useState<string | null>(null);
  const venueFrom = useRef('home');   // the tab a venue page was opened from, which the Android back button returns to
  // The tab to go back to from the You page or Crews (Android back button, and Crews' own back arrow).
  const [before, setBefore] = useState('home');
  // A line for the page to show once it opens, after the native You page logged out or deleted the account.
  const [pageNote, setPageNote] = useState<string | null>(null);   // read when the sign-in screen opens

  // The Map tab is the native Google map when this build has a Google Maps key (NATIVE_MAP) and the map hasn't
  // failed; otherwise it is the packed web map, as before.
  const [mapFailed, setMapFailed] = useState(false);
  const nativeMap = NATIVE_MAP && !mapFailed;
  const NATIVE_TABS = nativeMap ? BASE_TABS.concat('map') : BASE_TABS;
  const signedIn = !!session;
  const sessionKey = session ? session.user_id || 'in' : 'out';
  useEffect(() => { setWebLive(false); }, [sessionKey]);   // a different sign-in needs a fresh page
  const onWeb = !NATIVE_TABS.includes(tab);
  // Home and the native Map stay loaded once opened (hidden while another tab is on show), so switching back is
  // instant: Home keeps its place and the map isn't built from scratch, re-zoomed and re-fetched every time.
  const onMap = tab === 'map' && nativeMap;
  const onHome = !onWeb && !onMap && tab !== 'you' && tab !== 'messages' && tab !== 'friends' && tab !== 'crews' && tab !== 'events' && tab !== 'venue';
  const [mapSeen, setMapSeen] = useState(false);
  const [homeSeen, setHomeSeen] = useState(false);
  if (onMap && !mapSeen) setMapSeen(true);
  if (onHome && !homeSeen) setHomeSeen(true);
  useEffect(() => { setMapSeen(false); setHomeSeen(false); }, [sessionKey]);   // a different sign-in starts fresh
  const f = useFrendzy(signedIn && !authOwns, onWeb, sessionKey);
  // The map only takes new app state while it is on screen, and even then as a deferred value: a tap that changes
  // your status updates the switch, logo lights and dock first, and the map (pins in your colour) catches up after.
  const mapLatest = useRef(f);
  if (onMap || !mapLatest.current.state) mapLatest.current = f;
  const mapF = useDeferredValue(mapLatest.current);
  const me = f.state && f.state.me;
  const native = signedIn && !authOwns && f.phase === 'ready' && !!me;
  // Signed out, in the middle of signing up, or signed in as someone who never finished making an account.
  const needsAuth = session !== undefined && (!signedIn || authOwns || (f.phase === 'ready' && !me));

  // Open on the invite the app was launched with, and follow invite links tapped while it is open.
  useEffect(() => {
    // The invite code is kept until someone is signed in (the sign-up screen says a friend invited you), then the
    // friend request is sent (sendPendingInvite in docs/app.js).
    Linking.getInitialURL().then((url) => {
      const invite = inviteFrom(url);
      if (invite) { setPendingInvite(invite); setInviteTick((n) => n + 1); }
      setPage(WEB_URL);
    }).catch(() => setPage(WEB_URL));
    const sub = Linking.addEventListener('url', ({ url }) => {
      const invite = inviteFrom(url);
      if (invite) { setPendingInvite(invite); setInviteTick((n) => n + 1); }
    });
    return () => sub.remove();
  }, []);

  // The sign-in: read it once, then follow it (the page tells the app when it changes, and so does a log out).
  useEffect(() => {
    loadStoredSession().then((s) => { setLocalSession(s); if (!s) setAuthOwns(true); });
    return onSessionChange((s) => {
      setLocalSession(s);
      if (!s) { setTab('home'); setAuthOwns(true); }   // signed out: the sign-up and login screens show again
    });
  }, []);

  // The tabs visited, so back goes to the one before (like any phone app), and only leaves the app from Home.
  const tabHistory = useRef<string[]>([]);
  const lastTab = useRef(tab);
  const goingBack = useRef(false);
  useEffect(() => {
    if (lastTab.current !== tab) {
      if (!goingBack.current) tabHistory.current = tabHistory.current.concat(lastTab.current).slice(-20);
      goingBack.current = false;
      lastTab.current = tab;
    }
  }, [tab]);
  // Android back button: close an open screen, go back inside the page, then to the tab before, before leaving the app.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (adminOpen) { setAdminOpen(false); return true; }   // back from the Admin portal returns to the app
      if (runBack()) return true;
      if (onWeb && canGoBack && web.current) { web.current.goBack(); return true; }
      if (onWeb && native) { setTab(tab === 'venue' ? venueFrom.current : 'home'); return true; }
      if (native && tab === 'venue') { setTab(venueFrom.current); setVenue(null); return true; }
      if (native && (tab === 'you' || tab === 'crews')) { setTab(before); return true; }
      if (native && tab !== 'home') {
        let prev = tabHistory.current.pop();
        while (prev === tab || prev === 'venue') prev = tabHistory.current.pop();
        goingBack.current = true;
        setTab(prev || 'home');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [canGoBack, onWeb, native, tab, before, nativeMap, adminOpen]);

  // The page says which tab it moved to by itself (closing a venue, "Stop 2 on the Catch-up map", voting from a
  // venue page): Home and Sesh are native, so the app shows its own screen for those.
  const nativeNow = useRef(false);
  nativeNow.current = native;

  const onMessage = useCallback((e: WebViewMessageEvent) => {
    let msg: { type?: string; data?: { title?: string; text?: string; url?: string }; session?: Session | null; tab?: unknown } | null = null;
    try { msg = JSON.parse(e.nativeEvent.data); } catch { return; }
    if (msg?.type === 'ready') return;   // the packed page is past its own sign-in (the native screens do that now)
    // The page's sign-in changed (sign-up, login, a refreshed token, log out): the app keeps the new one.
    if (msg?.type === 'session') { setSession(msg.session || null); return; }
    // The page changed something else the native screens also keep (remembered phone, last username, tour).
    if (msg?.type === 'store') {
      const m = msg as { key?: unknown; value?: unknown };
      if (typeof m.key === 'string') pageStored(m.key, typeof m.value === 'string' ? m.value : null);
      return;
    }
    if (msg?.type === 'tab') {
      const got = typeof msg.tab === 'string' ? msg.tab : '';
      const next = got === 'sesh' ? 'home' : got;
      if (nativeNow.current && PAGE_TABS.indexOf(next) >= 0) setTab((now) => (now === next ? now : next));
      return;
    }
    if (msg?.type !== 'share' || !msg.data) return;
    const { title, text, url } = msg.data;
    const message = [text, url].filter(Boolean).join(' ');
    Share.share(Platform.OS === 'ios' && url ? { title, message: text || '', url } : { title, message }).catch(() => {});
  }, []);

  // Pages of the web app open inside the app; anything else (a venue's website, maps, email) opens outside it.
  const onNavigate = useCallback((req: WebViewNavigation & { isTopFrame?: boolean }) => {
    if (req.isTopFrame === false) return true;
    const url = req.url;
    if (url === 'about:blank' || url === page) return true;
    // Coming back to the app's own address (e.g. from the age check): show the packed page again, not the website.
    const own = WEB_ORIGIN + WEB_PATH;
    if (url === own.replace(/\/$/, '') || url.startsWith(own + '?') || url.startsWith(own + '#')) {
      setPage(url); setOpens((n) => n + 1);
      return false;
    }
    if (url.startsWith(own)) return true;
    // The 18+ age check runs on the provider's page; it stays in the app so it can send the person back here.
    if (AGE_CHECK_HOSTS.some((h) => url.startsWith(h))) return true;
    Linking.openURL(url).catch(() => {});
    return false;
  }, [page]);

  // Tapping a tab: Home and Sesh are native screens, the rest open the page. If the page is already open it
  // is just told to switch tabs, which keeps the map where it was.
  const pickTab = useCallback((want: string) => {
    // The Admin switch in the top bar (only shown to Cruzy staff). On the website the staff pages are cruzy.au itself.
    if (want === 'admin') {
      if (SITE) { try { window.location.assign('/'); } catch (e) {} return; }
      if (f.admin) setAdminOpen(true);
      return;
    }
    const next = want === 'sesh' ? 'home' : want;   // Home and Sesh are one page now
    if (next === tab) return;
    // 'you' and 'crews' remember where they were opened from; from Crews to You, back goes where Crews came from.
    if (next === 'you' || next === 'crews') setBefore(tab === 'crews' ? (before === 'you' ? 'home' : before) : tab === 'venue' ? venueFrom.current : tab);
    if (!NATIVE_TABS.includes(next) && webLive && web.current) {
      web.current.injectJavaScript('window.FrendzyNative && window.FrendzyNative.go(' + JSON.stringify(next) + '); true;');
      setTab(next);
      return;
    }
    setFailed(false);
    setTab(next);
    setVenue(null);
    if (!NATIVE_TABS.includes(next)) { setPage(WEB_URL); setOpens((n) => n + 1); setWebLive(true); }
  }, [tab, webLive, nativeMap, f.admin]);
  useEffect(() => { if (!f.admin) { setAdminOpen(false); setAdminReady(false); } }, [f.admin]);
  const staffUp = f.admin && !!(f.state && f.state.me);
  useEffect(() => {
    if (!staffUp || adminReady) return;
    const t = setTimeout(() => setAdminReady(true), 3000);
    return () => clearTimeout(t);
  }, [staffUp, adminReady]);   // signed out, or not staff any more

  // The native map can't be shown (the "simple map" link, or the map failed): the Map tab becomes the packed web map.
  const webMap = useCallback(() => {
    setMapFailed(true);
    setFailed(false);
    setPage(WEB_URL); setOpens((n) => n + 1);
  }, []);

  // A venue from Home, a sesh or the Map: its native page opens (VenuePage); back returns to where it came from.
  const openVenue = useCallback((id: string, from?: string) => {
    venueFrom.current = from || 'home';
    setVenue(id);
    setTab('venue');
  }, []);
  const closeVenue = useCallback(() => { setTab(venueFrom.current); setVenue(null); }, []);
  const venueToSesh = useCallback(() => { setTab('home'); setVenue(null); }, []);

  const openMapVenue = useCallback((id: string) => openVenue(id, 'map'), [openVenue]);
  const goHome = useCallback(() => setTab('home'), []);
  const goBefore = useCallback(() => setTab(before), [before]);
  const openPlanned = useCallback(() => pickTab('sesh'), [pickTab]);
  useEffect(() => { onPlannerOpens(() => pickTab('sesh')); }, [pickTab]);
  // "Message" on a friend's profile opens Messages on that friend's chat (a fresh Messages screen, so it opens there
  // even when Messages was already showing).
  const [chatOpens, setChatOpens] = useState(0);
  useEffect(() => onCrewChatWanted((id) => { chatWithCrew(id); setChatOpens((n) => n + 1); setTab('messages'); }), []);
  const openChatWith = useCallback((id: string) => { chatWith(id); setChatOpens((n) => n + 1); setTab('messages'); }, []);

  // Tapping a notification opens the screen it is about (Home, Sesh, Crews or Chats), once the native screens are up.
  const [tapTab, setTapTab] = useState<string | null>(null);
  useEffect(() => watchNotificationTaps(setTapTab), []);
  // Holding the app icon: Chats opens Chats; Go green switches you to green once you're signed in and on Home.
  const [wantGreen, setWantGreen] = useState(false);
  const [wantBump, setWantBump] = useState(false);
  useEffect(() => watchShortcuts((id) => { if (id === 'chats') setTapTab('messages'); else if (id === 'green') { setWantGreen(true); setTapTab('home'); } else if (id === 'bump') { setWantBump(true); setTapTab('friends'); } }), []);
  // Bump to add works whenever the app is open: a knock is sent to the server quietly, and the sheet only opens
  // if another phone bumped at the same moment. A knock with no match (a drop, a bag) shows nothing.
  const [bumpOpen, setBumpOpen] = useState(false);
  const [bumpStart, setBumpStart] = useState<BumpMatch | null>(null);
  const bumpRun = useRef(0);
  useEffect(() => { if (wantBump) { setWantBump(false); setBumpStart(null); setBumpOpen(true); } }, [wantBump]);
  useEffect(() => {
    // No other conditions: on Sarah's Pixel the app-state and tour checks kept this off while the Bump screen (which
    // listens by itself) worked. Android pauses the app, and its sensor, in the background anyway.
    if (!native || bumpOpen) return;
    // Every knock is sent, even while an earlier one is still being checked: lifting the phone or reaching towards
    // the other phone often counts as a small knock a second before the real one, and the real one must not be lost.
    // Only the newest knock's answer is used.
    return watchKnock(async () => {
      const run = ++bumpRun.current;
      try {
        let m: any = await rpc('bump');
        for (let i = 0; !m && i < 6 && run === bumpRun.current; i++) { await new Promise((r) => setTimeout(r, 500)); m = await rpc('bump_check'); }
        // Already friends: nothing to do, so stay quiet (a chance match shouldn't pop a sheet).
        if (run === bumpRun.current && m && m.pair && !m.friends) { thud(); setBumpStart(m); setBumpOpen(true); }
      } catch (e) { /* no signal: say nothing */ }
    }, true);
  }, [native, bumpOpen]);
  useEffect(() => {
    if (!wantGreen || !f.state || !f.state.me) return;
    setWantGreen(false);
    if (f.state.me.colour !== 'on') f.setColour('on');
  }, [wantGreen, f.state, f.setColour]);

  // Over-the-air updates: on opening, fetch the latest screens and code if there are any and restart into them,
  // so a merged change reaches this phone without a new build. Nothing happens in a build without updates.
  // Also checked whenever the app comes back to the front and every 5 minutes while open. An update found after the
  // first seconds is downloaded quietly and a pill offers to restart into it, so nobody has to close the app twice.
  const [updateReady, setUpdateReady] = useState(false);
  useEffect(() => {
    if (Platform.OS === 'web' || !Updates.isEnabled) return;
    const opened = Date.now();
    let busy = false;
    const check = () => {
      if (busy) return;
      busy = true;
      Updates.checkForUpdateAsync()
        .then((u) => (u.isAvailable ? Updates.fetchUpdateAsync().then((r) => {
          if (!r.isNew) return;
          if (Date.now() - opened < 4000) return Updates.reloadAsync();   // just opened: nothing is lost by restarting
          setUpdateReady(true);
        }) : undefined))
        .catch(() => {})
        .finally(() => { busy = false; });
    };
    check();
    const t = setInterval(check, 5 * 60 * 1000);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') check(); });
    return () => { clearInterval(t); sub.remove(); };
  }, []);
  useEffect(() => {
    if (!native || !tapTab) return;
    if (tapTab === 'admin' && !f.admin) return;   // a staff alert: wait until we know this account is staff
    setTapTab(null);
    if (tapTab.startsWith('chat:')) openChatWith(tapTab.slice(5));   // a friend's message: straight into that chat
    else pickTab(tapTab);
  }, [native, tapTab, pickTab, openChatWith, f.admin]);

  // The native You page logged out or deleted the account (it already cleared the sign-in): the login screen
  // opens and says what happened.
  const signedOut = useCallback((note: string) => {
    setPageNote(note);
    setAuthStart('login');
    setTour(false);
    setVenue(null);
  }, []);

  // The sign-up and login screens are done (a login, or the email step after sign-up): the native
  // screens load, and a new account gets the tour.
  const authDone = useCallback((r: AuthDone) => {
    setPageNote(null);
    setAuthOwns(false);
    if (r.you) { setBefore('home'); setTab('you'); } else setTab('home');
    if (r.tour) setTour(true);
    if (r.note) setTimeout(() => f.say(r.note as string), 600);
    f.retry();
  }, [f.retry, f.say]);

  // Everything the native screens do once a person is signed in and the screens are up.
  useEffect(() => {
    if (!native) return;
    const s = currentSession();
    registerPushToken(s ? s.user_id : null).catch(() => {});   // refreshes the push token when notifications are already allowed (never asks)
    if (tourPending()) setTour(true);
  }, [native]);
  // An invite link opened before or after signing in: the friend request goes out as soon as there is an account.
  useEffect(() => {
    if (!native || !pendingInvite()) return;
    const code = pendingInvite() as string;
    setPendingInvite(null);
    rpc('request_friend', { p_code: code }).then((r: any) => {
      if (r && r.state === 'accepted') f.say('You and ' + first(r.name) + ' are now friends.');
      else if (r) f.say('Friend request sent to ' + first(r.name) + '.');
      f.refresh();
    }, (e: ApiError) => { if (!e.signedOut) f.say(e.message); });
  }, [native, inviteTick]);

  if (failed) {
    return (
      <Layer><View style={styles.offline}>
        <Text style={styles.title}>{f.offline ? "No connection" : "Could not load Cruzy"}</Text>
        <Text style={styles.body}>{f.error || "Please try again."}</Text>
        <Pressable style={styles.button} onPress={() => { setFailed(false); f.retry(); web.current?.reload(); }} accessibilityRole="button">
          <Text style={styles.buttonText}>Try again</Text>
        </Pressable>
      </View></Layer>
    );
  }
  // The native screens could not reach the database at all.
  if (signedIn && f.phase === 'failed') {
    return (
      <Layer><View style={styles.offline}>
        <Text style={styles.title}>{f.offline ? "No connection" : "Could not load Cruzy"}</Text>
        <Text style={styles.body}>{f.error || "Please try again."}</Text>
        <Pressable style={styles.button} onPress={f.retry} accessibilityRole="button">
          <Text style={styles.buttonText}>Try again</Text>
        </Pressable>
      </View></Layer>
    );
  }

  if (!page || session === undefined) return <Layer><View style={styles.fill} /></Layer>;

  // On the website the login page is cruzy.au itself (it has the venue and staff log-ins too), so signed out goes there.
  if (SITE && (needsAuth || (signedIn && f.phase === 'computer'))) { leaveForLogin(); return <Layer><View style={styles.fill} /></Layer>; }

  // Not signed in, or in the middle of signing up: the native sign-up and login screens.
  if (needsAuth) return <Layer><Auth start={authStart} note={pageNote} onDone={authDone} /></Layer>;

  // The emailed login code, and the 18+ check, for an account that has just logged in.
  if (signedIn && f.phase === 'twostep') {
    return (
      <Layer>
        <TwoStep
          onDone={f.retry}
          onCancel={() => { clearTour(); setAuthStart('login'); setSession(null); }}
        />
      </Layer>
    );
  }
  if (signedIn && f.phase === 'age') {
    return <Layer><AgeCheck onPassed={() => { f.say("Thanks, you're verified."); f.retry(); }} /><Toast text={f.toast} /></Layer>;
  }
  if (signedIn && f.phase === 'loading') return <Layer><View style={styles.fill} /></Layer>;

  const webView = (
    <WebView
      key={opens}
      ref={web}
      source={{ html: APP_HTML, baseUrl: page }}
      style={styles.clearFill}
      containerStyle={styles.clearFill}
      originWhitelist={['https://*', 'http://*', 'about:*']}
      injectedJavaScriptBeforeContentLoaded={bridge(tab, tab === 'venue' ? venue : null)}
      injectedJavaScript={native ? HIDE_PAGE_TABS : undefined}
      onMessage={onMessage}
      onShouldStartLoadWithRequest={onNavigate}
      onNavigationStateChange={(nav) => setCanGoBack(nav.canGoBack)}
      onError={() => setFailed(true)}
      onHttpError={(e) => { if (e.nativeEvent.statusCode >= 500) setFailed(true); }}
      onContentProcessDidTerminate={() => web.current?.reload()}
      onRenderProcessGone={() => web.current?.reload()}
      setSupportMultipleWindows={false}
      allowsBackForwardNavigationGestures
      allowsInlineMediaPlayback
      domStorageEnabled
      geolocationEnabled
      javaScriptEnabled
      sharedCookiesEnabled
      pullToRefreshEnabled={false}
      overScrollMode="never"
      bounces={false}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}
      textZoom={100}
      webviewDebuggingEnabled={__DEV__}
    />
  );

  // Venue accounts are run from a computer.
  if (signedIn && f.phase === 'computer') {
    return (
      <Layer><View style={styles.offline}>
        <Text style={styles.title}>Use cruzy.au on a computer</Text>
        <Text style={styles.body}>Venue accounts are run from a computer. The phone app is for people going out.</Text>
        <Pressable style={styles.button} onPress={() => { clearTour(); setAuthStart('login'); setSession(null); }} accessibilityRole="button">
          <Text style={styles.buttonText}>Log out</Text>
        </Pressable>
      </View></Layer>
    );
  }

  if (!native) return <Layer><View style={styles.fill} /></Layer>;

  return (
    <Layer glow={me ? me.colour : undefined} edge={onMap} under>
      <Swipe tab={tab === 'venue' ? 'home' : tab} onPick={pickTab}>
      {webLive || onWeb ? <View style={onWeb ? styles.fill : styles.hidden}>{webView}</View> : null}
      {nativeMap && (mapSeen || onMap) ? (
        // Never display: 'none' for the map: that takes Google's map off the screen, and when it comes back
        // react-native-maps draws every pin and circle again without taking the old ones away (left as stuck
        // circles, plain red pins and pins that do nothing when tapped, Sarah 2026-12-15). It stays, see-through.
        <View style={onMap ? styles.fill : styles.away} pointerEvents={onMap ? 'auto' : 'none'}>
          <Shown.Provider value={onMap}>
            <MapGuard onFail={webMap}><MapTabMemo f={mapF} onOpenWeb={pickTab} onVenue={openMapVenue} onWebMap={webMap} /></MapGuard>
          </Shown.Provider>
        </View>
      ) : null}
      {homeSeen || onHome ? (
        <View style={onHome ? styles.clearFill : styles.hidden /* see-through: the status glow fades down behind the header */}>
          <Shown.Provider value={onHome}>
            <Sesh f={f} onOpenWeb={pickTab} onVenue={openVenue} />
          </Shown.Provider>
        </View>
      ) : null}
      {tab === 'events' ? <EventsTab f={f} onOpenWeb={pickTab} /> : null}
      {tab === 'venue' && venue ? <VenuePage key={venue} f={f} id={venue} onClose={closeVenue} onSesh={venueToSesh} /> : null}
      {tab === 'you' ? <You f={f} onOpenWeb={pickTab} onSignedOut={signedOut} />
        : tab === 'messages' ? <Messages key={chatOpens} f={f} onBack={goHome} onSesh={goHome} onOpenWeb={pickTab} />
        : tab === 'friends' ? <Friends f={f} onBack={goHome} onOpenWeb={pickTab} onBump={() => { setBumpStart(null); setBumpOpen(true); }} />
        : tab === 'crews' ? <Crews f={f} onBack={goBefore} onPlanned={openPlanned} onChat={(id) => { chatWithCrew(id); setChatOpens((n) => n + 1); setTab('messages'); }} />
        : null}
      </Swipe>
      {/* The dock floats over every tab, the way it does over the map: each screen runs straight under it. Off the
          map a soft fade into the page colour keeps the icons easy to see over whatever scrolls behind. */}
      <View style={[styles.floatTabs, { paddingBottom: inset.bottom }]} pointerEvents="box-none">
        {onMap ? null : <LinearGradient pointerEvents="none" colors={[fade(C.bg, 0), fade(C.bg, 0.94), C.bg]} locations={[0, 0.45, 1]} style={styles.dockFade} />}
        {/* No signal: say so above the dock on every tab. What was showing stays, and the app keeps trying by itself. */}
        {f.offline ? (
          <Pressable style={styles.noSignal} onPress={() => { f.refresh().catch(() => {}); }} accessibilityRole="button" accessibilityLabel="No signal. Tap to try again" testID="no-signal">
            <View style={styles.noSignalDot} />
            <Text style={styles.noSignalText} numberOfLines={1}>No signal. Showing what you had, trying again…</Text>
            <Text style={styles.noSignalTry}>Retry</Text>
          </Pressable>
        ) : null}
        <Tabs tab={tab === 'venue' ? 'home' : tab === 'crews' ? 'you' : tab === 'friends' ? 'home' : tab} requests={f.state ? f.state.requests_in.length : 0}
          colour={f.state && f.state.me ? f.state.me.colour : null} onPick={pickTab} onColour={f.setColour} />
      </View>
      <FriendProfileHost f={f} onMessages={openChatWith} />
      <TipHost />
      <AskHost />
      {me ? <WhatsNewHost hold={tour || thanks} staff={f.admin} /> : null}
      {updateReady ? (
        <Pressable accessibilityRole="button" onPress={() => { Updates.reloadAsync().catch(() => {}); }} style={styles.update}>
          <Text style={styles.updateText}>Update ready · tap to restart</Text>
        </Pressable>
      ) : null}
      {f.admin && (adminOpen || adminReady) ? <AdminPortal shown={adminOpen} onMessage={onMessage} onClose={() => setAdminOpen(false)} /> : null}
      <BumpSheet open={bumpOpen} start={bumpStart} onClose={() => { setBumpOpen(false); setBumpStart(null); }} onFriends={() => { f.refresh().catch(() => {}); }} />
      {tour && me ? (
        <Tour name={first(me.name)}
          onClose={() => { clearTour(); setTour(false); setThanks(true); }}
          onGuide={() => { clearTour(); setTour(false); startGuide(() => setThanks(true)); }} />
      ) : null}
      {thanks && me ? (
        <Thanks name={first(me.name)} invite={(me as any).invite_code}
          onFriends={() => pickTab('friends')}
          onClose={() => { setThanks(false); askAfterTour().catch(() => {}); }} />
      ) : null}
    </Layer>
  );
}

// The Admin portal, for Cruzy staff: the same Admin pages as cruzy.au/admin/, inside the app, signed in as the app
// is. The switch at the top goes back to the app. Who is staff is decided by the database (private.roles): the page
// only shows Admin to staff, and every admin call is refused for anyone else.
// It stays loaded while hidden (shown false), and reads the Admin numbers again each time it is shown.
function AdminPortal({ shown, onMessage, onClose }: { shown: boolean; onMessage: (e: WebViewMessageEvent) => void; onClose: () => void }) {
  const [failed, setFailed] = useState(false);
  const [opens, setOpens] = useState(0);
  const inset = useSafeAreaInsets();
  const admin = useRef<WebView>(null);
  const script = useRef(bridge(null, null, true)).current;
  const wasShown = useRef(shown);
  useEffect(() => {
    if (shown && !wasShown.current) admin.current?.injectJavaScript('window.FrendzyNative && window.FrendzyNative.adminShown && window.FrendzyNative.adminShown(); true;');
    wasShown.current = shown;
  }, [shown]);
  const onNavigate = useCallback((req: WebViewNavigation & { isTopFrame?: boolean }) => {
    if (req.isTopFrame === false || req.url === 'about:blank' || req.url.startsWith(WEB_ORIGIN + WEB_PATH)) return true;
    Linking.openURL(req.url).catch(() => {});
    return false;
  }, []);
  return (
    <View style={[StyleSheet.absoluteFill, styles.fill, shown ? null : styles.away, { paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }]} pointerEvents={shown ? 'auto' : 'none'}>
      <View style={styles.adminHead}>
        <Text style={styles.adminTitle}>Admin</Text>
        <View style={styles.adminSwitch} accessibilityRole="tablist">
          <Pressable onPress={onClose} accessibilityRole="tab" accessibilityState={{ selected: false }} style={styles.adminPart} testID="admin-to-app">
            <Text style={styles.adminPartText}>App</Text>
          </Pressable>
          <View accessibilityRole="tab" accessibilityState={{ selected: true }} style={[styles.adminPart, styles.adminPartOn]}>
            <Text style={[styles.adminPartText, styles.adminPartTextOn]}>Admin</Text>
          </View>
        </View>
      </View>
      {failed ? (
        <View style={styles.offline}>
          <Text style={styles.title}>Admin didn't load</Text>
          <Text style={styles.body}>Check your signal and try again.</Text>
          <Pressable style={styles.button} onPress={() => { setFailed(false); setOpens((n) => n + 1); }} accessibilityRole="button">
            <Text style={styles.buttonText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <WebView
          key={opens}
          ref={admin}
          source={{ html: APP_HTML, baseUrl: WEB_URL }}
          style={styles.fill}
          containerStyle={styles.fill}
          originWhitelist={['https://*', 'http://*', 'about:*']}
          injectedJavaScriptBeforeContentLoaded={script}
          onMessage={onMessage}
          onShouldStartLoadWithRequest={onNavigate}
          onError={() => setFailed(true)}
          setSupportMultipleWindows={false}
          domStorageEnabled
          javaScriptEnabled
          pullToRefreshEnabled={false}
          overScrollMode="never"
          bounces={false}
          textZoom={100}
          webviewDebuggingEnabled={__DEV__}
        />
      )}
    </View>
  );
}

// The website's login page (cruzy.au/). Once only, even if the screen draws again before the browser leaves.
let leaving = false;
function leaveForLogin() {
  if (leaving) return;
  leaving = true;
  try { window.location.replace('/'); } catch (e) {}
}

export default function App() {
  useLook();   // draws everything again in the new colours when the look is changed in You
  // The web app's fonts, as .ttf files a phone can load (see assets/fonts).
  const [fontsReady] = useFonts({
    'TiltNeon-Regular': require('./assets/fonts/TiltNeon-Regular.ttf'),
    'Baloo2-ExtraBold': require('./assets/fonts/Baloo2-ExtraBold.ttf'),   // the Cruzy logo
    'Syne-ExtraBold': require('./assets/fonts/Syne-ExtraBold.ttf'),
    'Montserrat-Bold': require('./assets/fonts/Montserrat-Bold.ttf'),
    'Montserrat-ExtraBold': require('./assets/fonts/Montserrat-ExtraBold.ttf'),
    'Inter-Regular': require('./assets/fonts/Inter-Regular.ttf'),
    'Inter-Medium': require('./assets/fonts/Inter-Medium.ttf'),
    'Inter-Bold': require('./assets/fonts/Inter-Bold.ttf'),
    'Poppins-Bold': require('./assets/fonts/Poppins-Bold.ttf'),           // Midnight Pop's headings
    'Poppins-ExtraBold': require('./assets/fonts/Poppins-ExtraBold.ttf')
  });
  return (
    <SafeAreaProvider>
      <StatusBar style={C.dark ? 'light' : 'dark'} />
      <CrashGuard>{fontsReady ? <Shell /> : <Layer><View style={styles.fill} /></Layer>}</CrashGuard>
    </SafeAreaProvider>
  );
}

const styles = themed(() => StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  adminHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 8, backgroundColor: C.bg },
  adminTitle: { color: C.fg, fontFamily: F.display, fontSize: 22 },
  adminSwitch: { flexDirection: 'row', padding: 3, borderRadius: 20, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  adminPart: { paddingHorizontal: 16, paddingVertical: 6, borderRadius: 17 },
  adminPartOn: { backgroundColor: C.accent },
  adminPartText: { color: C.fg, fontFamily: F.bodyBold, fontSize: 14 },
  adminPartTextOn: { color: C.accentInk },
  fill: { flex: 1, backgroundColor: C.bg },
  clear: { backgroundColor: 'transparent' },
  clearFill: { flex: 1, backgroundColor: 'transparent' },
  hidden: { display: 'none' },
  away: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, opacity: 0, zIndex: -1 },
  floatTabs: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  update: { position: 'absolute', top: 56, alignSelf: 'center', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 16, backgroundColor: BRAND_PLUM, borderWidth: 1, borderColor: fade(C.on, 0.7) },
  updateText: { color: '#FFFFFF', fontFamily: F.bodyBold, fontSize: 13 },
  dockFade: { position: 'absolute', left: 0, right: 0, top: -24, bottom: 0 },
  noSignal: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 12, marginBottom: 6, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 14, backgroundColor: C.surface2, borderWidth: 1, borderColor: C.thinking },
  noSignalDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.thinking },
  noSignalText: { flex: 1, color: C.fg, fontFamily: F.body, fontSize: 13 },
  noSignalTry: { color: C.thinking, fontFamily: F.bodyBold, fontSize: 13 },
  offline: { flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center', padding: 32 },
  title: { color: C.fg, fontSize: 24, fontWeight: '800', marginBottom: 12 },
  body: { color: C.fg, opacity: 0.8, fontSize: 16, lineHeight: 22, textAlign: 'center', marginBottom: 24 },
  button: { backgroundColor: C.on, paddingVertical: 14, paddingHorizontal: 28, borderRadius: 28 },
  buttonText: { color: C.bg, fontSize: 16, fontWeight: '800' }
}));
