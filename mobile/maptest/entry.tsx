// Test-only entry for .github/workflows/map-emulator-check.yml: the workflow copies this over index.ts in a throwaway
// local build, so an Android emulator opens straight on the native Map tab with made-up venues (no login, no database).
// It logs "MAPTEST OK" once the map has drawn, or "MAPTEST ERROR" with the error if the Map tab throws.
// Never part of the real app: the real index.ts is untouched in the repo.
import { registerRootComponent } from 'expo';
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import MapTab from '../src/MapTab';
import { setSession } from '../src/session';
import { Shown } from '../src/Shown';

// About 1,500 made-up venues within 30 km of Joondalup, and some named ones to search for.
const KINDS = ['Cafe', 'Pub', 'Bar', 'Restaurant (Pizza)', 'Nightclub', 'Games (Bowling)', 'Games (Arcade)', 'Hotel', 'Cinema', 'Karaoke'];
let seed = 7;
const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const venues: any[] = [], pins: any[] = [];
for (let i = 0; i < 1500; i++) {
  const r = 30 * Math.sqrt(rand()), a = rand() * 2 * Math.PI;
  const lat = -31.745 + (r / 111.2) * Math.sin(a), lng = 115.766 + (r / 95) * Math.cos(a);
  venues.push({ id: 'v' + i, name: 'Venue ' + i, kind: KINDS[i % KINDS.length], ratings: 0 });
  pins.push({ id: 'v' + i, lat, lng });
}
[['Timezone Joondalup', 'Games (Arcade)', -31.744, 115.768], ["Dave & Buster's", 'Games (Arcade)', -31.6884, 115.7193], ['Joondalup Resort', 'Hotel', -31.749, 115.7516]]
  .forEach(([name, kind, lat, lng], i) => { venues.push({ id: 'n' + i, name, kind, ratings: 0 }); pins.push({ id: 'n' + i, lat, lng }); });

const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: any, opts?: any) => {
  const u = String(url);
  const json = (x: unknown) => new Response(JSON.stringify(x), { status: 200, headers: { 'Content-Type': 'application/json' } });
  // Australia-wide loading (migration 0088): venues in the asked-for half-degree squares, with where each one is.
  if (u.indexOf('/rpc/api_venues_in') >= 0) {
    let areas: string[] = [];
    try { areas = JSON.parse(String(opts && opts.body)).p_areas || []; } catch (e) { /* none */ }
    const at: Record<string, any> = {};
    pins.forEach((p) => { at[p.id] = p; });
    return json(venues.map((v) => ({ ...v, lat: at[v.id].lat, lng: at[v.id].lng }))
      .filter((v) => areas.includes(Math.floor(v.lat * 2) + ':' + Math.floor(v.lng * 2))));
  }
  if (u.indexOf('/rpc/api_venues_by_id') >= 0) return json([]);
  if (u.indexOf('/rpc/api_venues') >= 0) return json(venues);
  if (u.indexOf('/rpc/venue_pins') >= 0) return json(pins);
  if (u.indexOf('/rpc/') >= 0) return json(u.indexOf('buzz') >= 0 ? {} : []);
  if (u.indexOf('googleapis') >= 0 || u.indexOf('google') >= 0) return realFetch(url, opts);
  return json({});
}) as typeof fetch;
setSession({ access_token: 'test', refresh_token: 'test', expires_at: Math.floor(Date.now() / 1000) + 86400 * 30, user_id: 'me' });

const me = { id: 'me', name: 'Tester', invite_code: 'x', colour: 'amber', expires_at: null };
const f: any = new Proxy({
  phase: 'ready', state: new Proxy({ me, seshes: [], friends: [], requests_in: [], requests_out: [], messages: [] }, { get: (t: any, k) => (k in t ? t[k] : []) }), photos: {}, toast: '', busy: false,
  act: async () => null, say: () => {}, everyRead: () => () => {}, setColour: () => {}, refresh: () => {}
}, { get: (t: any, k) => (k in t ? t[k] : () => undefined) });

class Guard extends React.Component<{ children: React.ReactNode }, { err: string }> {
  state = { err: '' };
  static getDerivedStateFromError(e: Error) { return { err: String(e && e.message) }; }
  componentDidCatch(e: Error, info: any) { console.log('MAPTEST ERROR ' + (e && e.message) + '\n' + (e && e.stack) + '\n' + (info && info.componentStack)); }
  componentDidMount() { setTimeout(() => { if (!this.state.err) console.log('MAPTEST OK'); }, 15000); }
  render() { return this.state.err ? <View style={{ flex: 1, backgroundColor: '#400', padding: 40 }}><Text style={{ color: '#fff' }}>MAPTEST ERROR {this.state.err}</Text></View> : this.props.children; }
}

// "Leave the tab" takes the map off the screen with display none and puts it back (what switching tabs did).
function Test() {
  const [away, setAway] = React.useState(false);
  return (
    <SafeAreaProvider>
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <Pressable testID="maptest-away" onPress={() => setAway((x) => !x)} style={{ position: 'absolute', zIndex: 99, right: 0, bottom: 0, width: 60, height: 60, backgroundColor: '#f0f' }}><Text>{away ? 'back' : 'away'}</Text></Pressable>
        <View style={away ? { display: 'none' } : { flex: 1 }}>
        <Shown.Provider value={!away}>
          <Guard><MapTab f={f} onOpenWeb={() => {}} onVenue={() => {}} onWebMap={() => console.log('MAPTEST ERROR asked for the web map')} /></Guard>
        </Shown.Provider>
        </View>
      </View>
    </SafeAreaProvider>
  );
}
registerRootComponent(Test);
