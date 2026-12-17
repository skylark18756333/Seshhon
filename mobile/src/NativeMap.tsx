// The Map tab's map on the phone: Google Maps (react-native-maps) with the web map's look. Venue bubbles are plain
// Views (a round icon, the venue's name, a tag like "Top pick", a glow where it is busy), with no shadows and no
// gradients, so they draw the same on every Android phone. Markers stop tracking view changes once drawn; a bubble
// that changes (busy, open, picked) gets a new key and is drawn again.
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, PanResponder, Platform, StyleSheet, Text, View } from 'react-native';
import RNMapView, { Circle, Marker, Polyline, PROVIDER_GOOGLE, type Region } from 'react-native-maps';
import Icon from './Icon';
import type { LatLng, MapMarker, MapView } from './mapShared';
import { useShown } from './Shown';
import { C, F, fade, themed, useLook } from './theme';
import { useWalkRoute } from './walkRoute';

const BLUE = '#1F7BFF', GOAL = '#FF4757', FAR = '#8A90A0', HEAT = '#FF7A1A', RADAR = '#3DDC84', GOLD = '#FFC53D';
const CLEAR = 'transparent';
// colour a blended part of the way towards colour b (both #rrggbb): a dimmer pin that is still solid.
function mix(a: string, b: string, part: number): string {
  const p = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const x = p(a), y = p(b);
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * part).toString(16).padStart(2, '0')).join('');
}
const GLOW_SIZE = [0, 62, 80, 104];   // busy 0..3: the glow behind a bubble grows with how many are heading there
const NAMES_BELOW_DELTA = 0.02;       // about zoom 15 and closer, as the web map's "names" class
// From this radius up the map is zoomed out far enough that 30 full bubbles (a 116 x 88 box each, all of it tappable
// on Android) cover most of the screen, so a tap meant for the map opened a venue instead of dropping the pin. Out
// there a bubble is just its round icon in a small box, and the venue's name is on its card below the map.
const COMPACT_FROM_KM = 3;

// A dark map to match the app (Google's own style JSON; only used with the Google provider).
export const DARK_STYLE = [
  { elementType: 'geometry', stylers: [{ color: '#14161c' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#8a90a0' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#14161c' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#262a33' }] },
  { featureType: 'road', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0b0d12' }] }
];

// The same, for the light look: pale ground, no clutter.
export const LIGHT_STYLE = [
  { elementType: 'geometry', stylers: [{ color: '#ECE9E3' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#6B6B73' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#F4F2EE' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#FFFFFF' }] },
  { featureType: 'road', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#CFE0F0' }] }
];

export function Bubble({ m, compact, tint }: { m: MapMarker; compact: boolean; tint: string }) {
  // Plain venues take the person's own status colour (red, amber or green), like the radius circle.
  // A glowing map pin (Neon Night): a solid pin in the colour with the venue's dark icon inside, and a glow that fades
  // out round its head (stacked see-through circles: shadows draw differently on each Android phone). The point sits
  // on the venue. The picked venue glows stronger and has a light edge; far-off venues are grey, Middle venues gold.
  const colour = m.kind === 'far' ? FAR : m.kind === 'mid' ? GOLD : tint;
  const goal = m.kind === 'goal';
  // Venues the radar sweeps sit a little dimmer, and flash bright in the colour as the beam passes (the Radar layer).
  const dim = m.kind === 'near';
  const fill = dim ? mix(colour, C.dark ? C.bg : '#FFFFFF', 0.42) : colour;   // solid, with the icon inside
  const halo = (
    <>
      {GLOW_RINGS.map(([size, part]) => (
        <View key={size} style={[styles.halo, { top: (HALO - size) / 2, left: (HALO - size) / 2, width: size, height: size, borderRadius: size / 2, backgroundColor: fade(colour, Math.min(1, part * (goal ? 1.6 : dim ? 0.6 : 1))) }]} />
      ))}
    </>
  );
  const glyph = C.dark ? '#FFFFFF' : C.ink;   // a white icon on the solid colour (black in Daylight)
  if (m.stop) {
    return (
      <View style={styles.pinCell}>
        <View style={[styles.stop, { backgroundColor: tint }, m.stop.done && styles.stopDone]}>
          {m.stop.done ? <Icon name="tick" size={16} colour={C.muted} /> : <Text style={styles.stopText}>{m.stop.n}</Text>}
        </View>
        {m.names || m.kind === 'goal' ? <Text style={styles.name} numberOfLines={1}>{m.name}</Text> : null}
      </View>
    );
  }
  const glow = GLOW_SIZE[Math.min(3, m.busy)];
  // A group of venues close together: one pin with how many on it (tap to zoom in), instead of the icon.
  const mark = m.count && m.count > 1
    ? <Text style={[styles.groupText, { color: glyph }, m.count > 99 && styles.groupTextSmall]} numberOfLines={1}>{m.count > 999 ? '999+' : m.count}</Text>
    : m.art || <Icon name={m.glyph} size={18} colour={glyph} />;
  if (compact && m.kind !== 'goal') {
    const g = glow ? SMALL : 0;
    return (
      <View style={styles.small}>
        {g ? <View style={[styles.glow, { top: 0, left: 0, width: g, height: g, borderRadius: g / 2, backgroundColor: fade(HEAT, 0.28 + 0.08 * m.busy) }]} /> : null}
        {halo}
        <View style={styles.head}>
          <View style={[styles.drop, { borderColor: goal ? '#FFFFFF' : fade(C.dark ? '#000000' : '#FFFFFF', 0.35), backgroundColor: fill }]} />
          {mark}
          {m.open !== null ? <View style={[styles.badge, { backgroundColor: m.open ? C.on : C.off }]} /> : null}
        </View>
      </View>
    );
  }
  return (
    <View style={styles.pinCell}>
      {glow ? <View style={[styles.glow, { top: TOP + DISC / 2 - glow / 2, left: CELL_W / 2 - glow / 2, width: glow, height: glow, borderRadius: glow / 2, backgroundColor: fade(HEAT, 0.28 + 0.08 * m.busy) }]} /> : null}
      <View style={styles.top}>{m.tag && m.kind !== 'far' ? <Text style={[styles.tag, { backgroundColor: tint }]} numberOfLines={1}>{m.tag}</Text> : null}</View>
      <View style={[styles.haloAt, { top: TOP + DISC / 2 - HALO / 2 }]}>{halo}</View>
      <View style={styles.head}>
        <View style={[styles.drop, { borderColor: goal ? '#FFFFFF' : fade(C.dark ? '#000000' : '#FFFFFF', 0.35), backgroundColor: fill }]} />
        {mark}
        {m.open !== null ? <View style={[styles.badge, { backgroundColor: m.open ? C.on : C.off }]} /> : null}
      </View>
      <View style={styles.pinBottom}>{m.names || m.kind === 'goal' || m.busy ? <Text style={styles.name} numberOfLines={1}>{m.name}</Text> : null}</View>
    </View>
  );
}

function SpotMark({ mine, name, tint, photo }: { mine: boolean; name: string; tint: string; photo?: string }) {
  // The same box either way (centre 44 dp down), so the marker never changes size when you move the spot.
  if (!mine) return <View style={styles.cell}><View style={[styles.youOuter, { marginTop: 22 }]}><View style={styles.youDot} /></View></View>;
  return (
    <View style={styles.cell}>
      <View style={styles.top} />
      <View style={[styles.haloAt, { top: TOP + DISC / 2 - HALO / 2 }]}>
        {GLOW_RINGS.map(([size, part]) => (
          <View key={size} style={[styles.halo, { top: (HALO - size) / 2, left: (HALO - size) / 2, width: size, height: size, borderRadius: size / 2, backgroundColor: fade(tint, part * 1.4) }]} />
        ))}
      </View>
      <View style={[styles.me, { borderColor: tint }]}>
        {photo
          ? <Image source={{ uri: photo }} style={styles.mePhoto} />   // your profile photo, in your status ring
          : <Text style={[styles.meText, { color: tint }]}>{(name || 'Me').trim().charAt(0).toUpperCase()}</Text>}
      </View>
      <View style={styles.bottom}><Text style={[styles.meLabel, { color: tint, borderColor: fade(tint, 0.6) }]}>Me</Text></View>
    </View>
  );
}

// A custom marker has to be drawn once before the map can freeze it into a picture; frozen straight away, Android
// shows a bare default pin. So it tracks its view for a moment, then stops (which keeps 60 of them fast).
// sig: what the bubble shows. When it changes the same marker tracks again briefly to redraw its picture, instead of
// being thrown away and made again (remounting markers on Android was a likely cause of the map closing the app).
function Pin({ children, sig, ...rest }: React.ComponentProps<typeof Marker> & { sig?: string }) {
  const [track, setTrack] = useState(true);
  useEffect(() => { setTrack(true); const t = setTimeout(() => setTrack(false), 1500); return () => clearTimeout(t); }, [sig]);
  return <Marker {...rest} tracksViewChanges={track}>{children}</Marker>;
}

// One venue on the map. Drawn again only when its own bubble changes, so the rest of the screen redrawing (a friend
// going green, the five-second refresh) never makes the map update all 60 markers at once.
// on: false hides the marker instead of taking it off the map. Markers taken off the map (or made again) were left
// behind on Android as plain red Google pins (Sarah, 2026-12-14), so a marker, once made, is kept and reused.
const VenuePin = memo(function VenuePin({ m, sig, compact, tint, on, onPick }: { m: MapMarker; sig: string; compact: boolean; tint: string; on: boolean; onPick: (id: string) => void }) {
  const press = useCallback((e: { stopPropagation: () => void }) => { e.stopPropagation(); if (on) onPick(m.id); }, [m.id, on, onPick]);
  // A hidden slot is parked far off (Google still lets you tap a see-through marker).
  const coordinate = on ? { latitude: m.at[0], longitude: m.at[1] } : PARKED;
  return (
    <Pin
      sig={sig}
      coordinate={coordinate}
      anchor={m.stop ? STOP_AT : compact && m.kind !== 'goal' ? SMALL_TIP : CELL_TIP}
      opacity={on ? 1 : 0}
      tappable={on}
      zIndex={!on ? -1 : m.kind === 'goal' ? 1000 : m.stop ? 500 - m.stop.n : m.busy * 100 + (m.tag ? 50 : 0) + (m.count ? 20 : 0)}
      onPress={press}
    >
      <Bubble m={m} compact={compact} tint={tint} />
    </Pin>
  );
}, (a, b) => a.sig === b.sig && a.on === b.on && a.compact === b.compact && a.onPick === b.onPick && a.m.id === b.m.id && a.m.at[0] === b.m.at[0] && a.m.at[1] === b.m.at[1] && a.m.name === b.m.name);
// (Everything else a bubble shows is in sig, so a change there redraws the same marker.)

/* ---------- the radar sweep (Map tab) ---------- */
// A beam goes round the radius circle every few seconds, and each venue pin lights up as it passes (a bright glow that
// fades) as the beam passes it. It is a see-through layer over the map: the map's own pins never change, so tapping
// stays easy and nothing on the map is redrawn. Everything moves on the native animation driver from one value, so
// the JS thread does no work per frame. The layer is worked out again only when the map stops moving, and hidden
// while it moves.
const SWEEP_MS = 4000, FAN = 9, FAN_DEG = 4.5, FADE = 0.65, BLIPS_MAX = 30, SETTLE_MS = 180;
type Px = { x: number; y: number };
type Blip = { id: string; x: number; y: number; at: number; glyph: MapMarker['glyph']; label?: string };   // at: where round the circle, 0 to 1 clockwise from east

// Opacity (or size) over one turn for a blip that the beam reaches at `at`: full when the beam passes, then fading.
function blipCurve(at: number, peak: number, rest: number) {
  const value = (t: number) => { const d = (t - at + 1) % 1; return d < FADE ? peak - (peak - rest) * (d / FADE) : rest; };
  const pts = new Set<number>([0, 1]);
  for (let i = 1; i < 12; i++) pts.add(i / 12);
  const just = Math.max(0, at - 0.002);
  pts.add(just); pts.add(at); pts.add(Math.min(1, (at + FADE) % 1));
  const input = Array.from(pts).sort((a, b) => a - b).filter((x, i, a) => i === 0 || x > a[i - 1]);
  return { inputRange: input, outputRange: input.map((t) => (t === just && just !== at ? rest : value(t))) };
}

// The radar owns its turning value and starts it when it appears. (A value shared with the map stopped for good
// the first time the map moved: hiding the layer detaches the value, and detaching an Animated value stops it.)
const Radar = memo(function Radar({ centre, r, blips, active, tint }: { centre: Px; r: number; blips: Blip[]; active: boolean; tint: string }) {
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!active) return;
    const loop = Animated.loop(Animated.timing(turn, { toValue: 1, duration: SWEEP_MS, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [active, turn]);
  // Made once (and once per set of blips), so a redraw never swaps the nodes the turning value drives.
  const spin = useMemo(() => turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }), [turn]);
  const anims = useMemo(() => blips.map((b) => ({ b, op: turn.interpolate(blipCurve(b.at, 1, 0)), sc: turn.interpolate(blipCurve(b.at, 1.08, 1)) })), []); // eslint-disable-line react-hooks/exhaustive-deps
  const box = { position: 'absolute' as const, left: centre.x - r, top: centre.y - r, width: r * 2, height: r * 2 };
  // Fades in once the map has settled, so it never pops in at the wrong place.
  const shownIn = useRef(new Animated.Value(0)).current;
  useEffect(() => { Animated.timing(shownIn, { toValue: 1, duration: 260, useNativeDriver: true }).start(); }, [shownIn]);
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity: shownIn }]} pointerEvents="none">
      <Animated.View style={[box, { transform: [{ rotate: spin }] }]}>
        {Array.from({ length: FAN }).map((_, i) => (
          // The beam's bright edge, then a fan of fainter lines trailing behind it.
          <View key={i} style={[StyleSheet.absoluteFill, { transform: [{ rotate: -i * FAN_DEG + 'deg' }] }]}>
            <View style={{ position: 'absolute', left: r, top: r - (i ? 1.5 : 1), width: r, height: i ? 3 : 2, borderRadius: 2,
              backgroundColor: i ? fade(tint, 0.32 * (1 - i / FAN)) : tint }} />
          </View>
        ))}
      </Animated.View>
      {anims.map(({ b, op, sc }) => (
        // The pin itself lights up as the beam passes: the same pin at full colour with a strong glow, laid exactly
        // over the dimmer one (its head sits TIP_DROP above the point), then it fades back.
        <Animated.View key={b.id} style={[styles.flash, { left: b.x - HALO / 2, top: b.y - TIP_DROP - HALO / 2, opacity: op, transform: [{ scale: sc }] }]}>
          {GLOW_RINGS.map(([size, part]) => (
            <View key={size} style={[styles.halo, { top: (HALO - size) / 2, left: (HALO - size) / 2, width: size, height: size, borderRadius: size / 2, backgroundColor: fade(tint, Math.min(1, part * 2)) }]} />
          ))}
          <View style={[styles.drop, { top: (HALO - PIN) / 2, left: (HALO - PIN) / 2, borderColor: fade('#FFFFFF', 0.5), backgroundColor: tint }]} />
          {b.label
            ? <Text style={[styles.groupText, { color: C.dark ? '#FFFFFF' : C.ink }, b.label.length > 2 && styles.groupTextSmall]}>{b.label}</Text>
            : <Icon name={b.glyph} size={18} colour={C.dark ? '#FFFFFF' : C.ink} />}
        </Animated.View>
      ))}
    </Animated.View>
  );
});

// The radar circle's edge handle (Sarah, 2026-12-15): hold the knob on the edge and drag it out or in to make the
// distance bigger or smaller. While dragging, a ring and the distance follow your finger; letting go sets it.
const EDGE_KNOB = 30;
function EdgeHandle({ c, r, km, tint, onDone }: { c: Px; r: number; km: number; tint: string; onDone: (km: number) => void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const live = useRef({ r, km, onDone }); live.current = { r, km, onDone };
  const pr = useMemo(() => {
    const size = (g: { dx: number; dy: number }) => Math.max(12, Math.hypot(live.current.r + g.dx, g.dy));
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => setDrag(live.current.r),
      onPanResponderMove: (_, g) => setDrag(size(g)),
      onPanResponderRelease: (_, g) => { const R = size(g); setDrag(null); live.current.onDone(live.current.km * R / live.current.r); },
      onPanResponderTerminate: () => setDrag(null)
    });
  }, []);
  const R = drag !== null ? drag : r;
  const label = roundKm(km * R / r) + ' km';
  return (
    <>
      {drag !== null ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: c.x - R, top: c.y - R, width: R * 2, height: R * 2, borderRadius: R, borderWidth: 2.5, borderColor: tint, backgroundColor: fade(tint, 0.1) }} />
      ) : null}
      <View {...pr.panHandlers} accessibilityLabel={'Drag to change the distance, now ' + label} hitSlop={14}
        style={{ position: 'absolute', left: c.x + R - EDGE_KNOB / 2, top: c.y - EDGE_KNOB / 2, width: EDGE_KNOB, height: EDGE_KNOB, borderRadius: EDGE_KNOB / 2, backgroundColor: C.dark ? C.bg : '#fff', borderWidth: 3, borderColor: tint, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: tint }} />
      </View>
      {drag !== null ? (
        <Text pointerEvents="none" style={[styles.edgeLabel, { left: c.x + R - 40, top: c.y - EDGE_KNOB / 2 - 30, borderColor: tint }]}>{label}</Text>
      ) : null}
    </>
  );
}
// Distances the edge handle lands on: half kilometres up to 5 km, whole ones after, 0.5 to 50 km.
export function roundKm(n: number): number {
  const k = Math.min(50, Math.max(0.5, n));
  return k < 5 ? Math.round(k * 2) / 2 : Math.round(k);
}

// A catch-up stop's circle centre, in the same box as a full pin (so a slot never changes size).
const STOP_AT = { x: 0.5, y: (24 + 20) / 96 };
// Venue pins sit on their point, not their middle: the head's centre plus half the pin's diagonal, down the box.
const TIP_DROP = 18 * Math.SQRT2;   // PIN / 2 * sqrt 2
export const CELL_TIP = { x: 0.5, y: (24 + 20 + TIP_DROP) / 96 };   // TOP + DISC / 2 + TIP_DROP, over the pin cell's height
const SMALL_TIP = { x: 0.5, y: (24 + TIP_DROP) / 52 };         // SMALL / 2 + TIP_DROP, over the small box's height
// Nothing phones close the app as soon as the Google map opens (Adam, 2026-11-03), while other Android phones are
// fine. Those phones use Google's older map drawing engine; every other phone keeps the current one.
const maker = String(((Platform.constants || {}) as { Manufacturer?: string; Brand?: string }).Manufacturer || ((Platform.constants || {}) as { Brand?: string }).Brand || '').toLowerCase();
const RENDERER: 'LATEST' | 'LEGACY' = Platform.OS === 'android' && maker.indexOf('nothing') >= 0 ? 'LEGACY' : 'LATEST';

// The most venue pins (or groups) on the map at once, in small zoomed-out boxes and in full bubbles.
const POOL_SMALL = 60, POOL_FULL = 40;
type Slot = { m: MapMarker; on: boolean };
// Where hidden slots wait, out of reach of a tap.
const PARKED = { latitude: -85, longitude: 0 };
const EMPTY = (box: string, i: number): Slot => ({ on: false, m: { id: 'empty-' + box + i, at: [PARKED.latitude, PARKED.longitude], name: '', kind: 'near', glyph: 'fork', tag: '', busy: 0, open: null, names: false, stop: null } });
// Everything on the Google map (circles, the walk line, the spot, every pin slot) is made once, in one fixed order,
// when the map is ready, and only ever changed in place, never added or taken away. react-native-maps on Android
// tracks the map's children by position and, when one is added in the middle, writes over the one already there:
// that left plain red pins, extra radar circles and pins that do nothing when tapped (Sarah, 2026-12-15).

const DOUBLE_MS = 400, DOUBLE_PX = 60;   // two taps within this time and distance count as a double tap

const edge = { top: 60, right: 40, bottom: 60, left: 40 };

// Memoised: the map is only touched when what it shows changes.
export default memo(NativeMap);
function NativeMap(p: MapView) {
  const tint = p.tint || BLUE;   // the person's status colour where the screen gives it (the Map tab), else the old blue
  const ring = p.tint || RADAR;  // the radar circle: status colour, else green
  const map = useRef<RNMapView>(null);
  // Double tap moves the pin, on every phone. Google's own double-tap event doesn't arrive on some Android phones,
  // so two quick taps close together are also counted here; whichever comes first wins and the other is ignored.
  const lastTap = useRef<{ at: number; x: number; y: number } | null>(null);
  const movedAt = useRef(0);
  const movePin = useCallback((c: { latitude: number; longitude: number } | undefined) => {
    if (!c || Date.now() - movedAt.current < DOUBLE_MS) return;
    movedAt.current = Date.now();
    lastTap.current = null;
    pressRef.current([c.latitude, c.longitude]);
  }, []);
  const pressRef = useRef(p.onMapPress); pressRef.current = p.onMapPress;
  const tapRef = useRef(p.onMapTap); tapRef.current = p.onMapTap;
  const onTap = useCallback((e: { nativeEvent?: { coordinate?: { latitude: number; longitude: number }; position?: { x: number; y: number }; action?: string } }) => {
    const n = e && e.nativeEvent;
    if (n && n.action === 'marker-press') return;
    if (tapRef.current) tapRef.current();
    const c = n && n.coordinate, pos = n && n.position;
    if (!c) return;
    const now = Date.now(), last = lastTap.current, x = pos ? pos.x : 0, y = pos ? pos.y : 0;
    if (last && now - last.at < DOUBLE_MS && (!pos || Math.abs(x - last.x) + Math.abs(y - last.y) < DOUBLE_PX)) movePin(c);
    else lastTap.current = { at: now, x, y };
  }, [movePin]);
  const onDouble = useCallback((e: { nativeEvent?: { coordinate?: { latitude: number; longitude: number } } }) => movePin(e && e.nativeEvent && e.nativeEvent.coordinate), [movePin]);
  const onLong = useCallback((e: { nativeEvent?: { coordinate?: { latitude: number; longitude: number } } }) => {
    const c = e && e.nativeEvent && e.nativeEvent.coordinate;
    if (c) { movedAt.current = Date.now(); pressRef.current([c.latitude, c.longitude]); }
  }, []);
  const onPickRef = useRef(p.onPick); onPickRef.current = p.onPick;
  const onPick = useCallback((id: string) => onPickRef.current(id), []);
  const names = useRef<boolean | null>(null);
  const first = useRef(true);
  // Google's map is ready. Until then the padding isn't set (setting it early crashed the app on Android, Sarah's
  // Pixel bug report, 2026-11-04), the markers aren't added (some were lost, Sesh Map 2026-11-04) and the camera
  // isn't moved (it was ignored, so the Catch-up map didn't show all its stops).
  const [ready, setReady] = useState(false);
  // A second "map ready" from the same map means Android took the map off the screen and put it back. When it does,
  // react-native-maps adds every pin and circle to Google's map again without taking the old ones away, which
  // leaves stuck copies (an old radar circle with its pins, plain red pins, pins that do nothing when tapped;
  // Sarah 2026-12-15). So the map is then made again from scratch, where the camera was.
  const [gen, setGen] = useState(0);
  const readies = useRef(0);
  const lastRegion = useRef<Region | null>(null);
  const fitDone = useRef(-1);
  const onReady = useCallback(() => {
    readies.current += 1;
    console.log('map: ready ' + readies.current + ' (map ' + gen + ')');
    if (readies.current > 1) { readies.current = 0; setReady(false); setGen((g) => g + 1); return; }
    setReady(true);
  }, [gen]);
  // Moving the spot or changing the distance also makes the map again from scratch, so nothing from the last circle
  // can stay behind on Google's map, however it got there.
  const spotKey = p.centre.join(',') + '|' + p.radiusKm + '|' + p.chosen;
  const lastSpot = useRef(spotKey);
  useEffect(() => {
    if (lastSpot.current === spotKey) return;
    lastSpot.current = spotKey;
    readies.current = 0; setReady(false); setGen((g) => g + 1);
  }, [spotKey]);
  const walk = useWalkRoute(p.route);   // the stops joined along footpaths and streets, not through buildings
  const look = useLook();   // markers are drawn once and frozen, so a new look draws them again

  // The radar layer: where the circle and the venues are on the screen, read when the map stops moving.
  const shown = useShown();
  const moving = useRef(false);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [geom, setGeom] = useState<{ key: string; c: Px; r: number; blips: Blip[] } | null>(null);
  const [calm, setCalm] = useState(false);   // the phone asks for less motion
  useEffect(() => { AccessibilityInfo.isReduceMotionEnabled().then(setCalm, () => {}); }, []);
  const radarOn = !!p.radar && p.chosen && !calm;
  // Only the first few venues blip (the busiest and nearest), and only when that set changes is anything read again.
  const blipKey = p.markers.filter((m) => m.kind === 'near' && !m.stop).slice(0, BLIPS_MAX).map((m) => m.id + '@' + m.at.join(',')).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const blipList = useMemo(() => p.markers.filter((m) => m.kind === 'near' && !m.stop).slice(0, BLIPS_MAX), [blipKey]);
  const measure = useCallback(async () => {
    const m = map.current;
    if (!m || !radarOn) return;
    try {
      const dLat = p.radiusKm / 111.2;
      const [c, e] = await Promise.all([
        m.pointForCoordinate({ latitude: p.centre[0], longitude: p.centre[1] }),
        m.pointForCoordinate({ latitude: p.centre[0] + dLat, longitude: p.centre[1] })
      ]);
      const r = Math.hypot(e.x - c.x, e.y - c.y);
      const pts = await Promise.all(blipList.map((b) => m.pointForCoordinate({ latitude: b.at[0], longitude: b.at[1] })));
      const blips = blipList.map((b, i) => {
        // Timed on the pin's head (TIP_DROP above its point), where it is seen: close to the centre the point and the
        // head are at quite different angles, so those pins lit up late.
        const a = Math.atan2(pts[i].y - TIP_DROP - c.y, pts[i].x - c.x);
        return { id: b.id, x: pts[i].x, y: pts[i].y, at: ((a / (2 * Math.PI)) + 1) % 1, glyph: b.glyph, label: b.count && b.count > 1 ? (b.count > 999 ? '999+' : String(b.count)) : undefined };
      });
      if (!moving.current) setGeom({ key: [Math.round(c.x), Math.round(c.y), Math.round(r)].map(String).concat(blips.map((b) => b.id + Math.round(b.x) + ',' + Math.round(b.y))).join('|'), c, r, blips });   // a move that started meanwhile wins: it is read again when it stops
    } catch (err) { /* the map isn't ready yet: the next stop tries again */ }
  }, [radarOn, p.radiusKm, p.centre, blipList]);
  const measureSoon = useCallback(() => {
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => { settle.current = null; if (!moving.current) measure(); }, SETTLE_MS);
  }, [measure]);
  useEffect(() => { measureSoon(); }, [measureSoon]);
  useEffect(() => () => { if (settle.current) clearTimeout(settle.current); }, []);

  // Move to show the circle or the search hits when the screen asks for it.
  useEffect(() => {
    if (!ready || !p.fit.coords.length || fitDone.current === p.fit.key) return;
    const t = setTimeout(() => {
      if (!map.current) return;
      if (p.fit.coords.length === 1) {
        map.current.animateToRegion({ latitude: p.fit.coords[0][0], longitude: p.fit.coords[0][1], latitudeDelta: 0.008, longitudeDelta: 0.008 }, first.current ? 0 : 300);
      } else {
        map.current.fitToCoordinates(p.fit.coords.map((c) => ({ latitude: c[0], longitude: c[1] })), { edgePadding: edge, animated: !first.current });
      }
      first.current = false;
      fitDone.current = p.fit.key;
    }, 50);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.fit.key, ready]);

  // A venue picked from the list: bring it into view without zooming out.
  useEffect(() => {
    if (!p.focus || !map.current) return;
    map.current.animateCamera({ center: { latitude: p.focus.at[0], longitude: p.focus.at[1] } }, { duration: 250 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.focus && p.focus.key]);

  const compact = p.radiusKm >= COMPACT_FROM_KM;
  // The markers in their slots. A venue keeps its slot while it stays on the map; slots no longer needed are hidden,
  // never removed (removed ones stayed behind as red pins), and are handed to the next venues that need one.
  const pool = useRef<{ small: Slot[]; full: Slot[] }>({ small: [], full: [] });
  const slots = useMemo(() => {
    const want = { small: [] as MapMarker[], full: [] as MapMarker[] };
    p.markers.forEach((m) => (compact && m.kind !== 'goal' && !m.stop ? want.small : want.full).push(m));
    const place = (old: Slot[], list: MapMarker[], max: number, box: string): Slot[] => {
      const next: Slot[] = Array.from({ length: max }, (_, i) => (old[i] ? { m: old[i].m, on: false } : EMPTY(box, i)));
      const at: Record<string, number> = {};
      old.forEach((s, i) => { at[s.m.id] = i; });
      const rest: MapMarker[] = [];
      list.slice(0, max).forEach((m) => { const i = at[m.id]; if (i !== undefined && !next[i].on) next[i] = { m, on: true }; else rest.push(m); });
      let j = 0;
      rest.forEach((m) => {
        while (j < next.length && next[j].on) j++;
        if (j < next.length) next[j] = { m, on: true };
        j++;
      });
      return next;
    };
    pool.current = { small: place(pool.current.small, want.small, POOL_SMALL, 'small'), full: place(pool.current.full, want.full, POOL_FULL, 'full') };
    return pool.current;
  }, [p.markers, compact]);
  const ctr = { latitude: p.centre[0], longitude: p.centre[1] };
  const plainOn = p.chosen && !p.radar, radarRings = p.chosen && !!p.radar;
  const padNow = useMemo(() => (p.pad ? { top: p.pad.top, bottom: p.pad.bottom, left: 0, right: 0 } : undefined), [p.pad]);
  const padding = ready ? padNow : undefined;
  const onRegion = (r: Region) => {
    lastRegion.current = r;
    const near = r.latitudeDelta < NAMES_BELOW_DELTA;
    if (names.current !== near) { names.current = near; p.onZoom(near); }
    if (p.onView) p.onView({ lat: r.latitude, lng: r.longitude, dLat: r.latitudeDelta, dLng: r.longitudeDelta });
    moving.current = false;
    measureSoon();
  };
  // Hide the radar while the map moves (it would lag behind the map), once per move, not on every frame. It comes
  // back, fading in at the right place, a moment after the map stops.
  const onMove = () => { if (!moving.current) { moving.current = true; if (settle.current) { clearTimeout(settle.current); settle.current = null; } setGeom(null); } };

  return (
    <View style={styles.map}>
    <RNMapView
      key={'map' + gen}
      ref={map}
      style={styles.map}
      provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
      googleRenderer={RENDERER}
      customMapStyle={Platform.OS === 'android' ? (C.dark ? DARK_STYLE : LIGHT_STYLE) : undefined}
      initialRegion={lastRegion.current || { latitude: p.centre[0], longitude: p.centre[1], latitudeDelta: 0.12, longitudeDelta: 0.12 }}
      // Sarah: a single tap shouldn't move your spot (too easy to do by accident). A double tap moves the pin there
      // (instead of zooming in), and so does a long press, even on top of a venue bubble. A single tap just closes
      // whatever card is open.
      onPress={onTap}
      onDoublePress={onDouble}
      onLongPress={onLong}
      zoomTapEnabled={false}
      onRegionChangeComplete={onRegion}
      mapPadding={padding}
      onMapReady={onReady}
      onRegionChange={radarOn ? onMove : undefined}
      rotateEnabled={false}
      pitchEnabled={false}
      toolbarEnabled={false}
      showsUserLocation={false}
      showsMyLocationButton={false}
      showsCompass={false}
      accessibilityLabel="Map of venues"
    >
      {ready ? [
        // The plain radius circle (other maps) and the radar's glow ring, green edge and two faint inner rings
        // (the Map tab). All always there; the ones not wanted are see-through with no size.
        <Circle key="c-plain" center={ctr} radius={plainOn ? p.radiusKm * 1000 : 0} strokeColor={plainOn ? BLUE : CLEAR} strokeWidth={2} fillColor={plainOn ? fade(BLUE, 0.1) : CLEAR} lineDashPattern={[12, 10]} />,
        <Circle key="c-glow" center={ctr} radius={radarRings ? p.radiusKm * 1000 : 0} strokeColor={radarRings ? fade(ring, 0.25) : CLEAR} strokeWidth={14} fillColor={radarRings ? fade(ring, 0.08) : CLEAR} />,
        <Circle key="c-edge" center={ctr} radius={radarRings ? p.radiusKm * 1000 : 0} strokeColor={radarRings ? ring : CLEAR} strokeWidth={2.5} fillColor={CLEAR} />,
        <Circle key="c-r2" center={ctr} radius={radarRings ? p.radiusKm * 667 : 0} strokeColor={radarRings ? fade(ring, 0.35) : CLEAR} strokeWidth={1} fillColor={radarRings ? fade(ring, 0.04) : CLEAR} />,
        <Circle key="c-r1" center={ctr} radius={radarRings ? p.radiusKm * 333 : 0} strokeColor={radarRings ? fade(ring, 0.35) : CLEAR} strokeWidth={1} fillColor={radarRings ? fade(ring, 0.05) : CLEAR} />,
        <Polyline key="walk" coordinates={walk.length >= 2 ? walk.map((c) => ({ latitude: c[0], longitude: c[1] })) : [ctr, ctr]} strokeColor={walk.length >= 2 ? BLUE : CLEAR} strokeWidth={4} lineDashPattern={[1, 10]} lineCap="round" />,
        <Pin key="spot" sig={look + p.mine + ring + (p.mePhoto ? p.mePhoto.length : 0)} coordinate={p.chosen ? ctr : PARKED} opacity={p.chosen ? 1 : 0} anchor={{ x: 0.5, y: 0.5 }} tappable={false} zIndex={1}>
          <SpotMark mine={p.mine} name={p.meName} tint={ring} photo={p.mePhoto} />
        </Pin>
      ] : null}
      {ready && (['small', 'full'] as const).map((box) => slots[box].map((s, i) => (
        <VenuePin
          // Each slot keeps one size for good (small zoomed-out boxes, or full bubbles): changing a custom marker's
          // size in place on Android closed the app. A slot shows whichever venue it is given and redraws in place.
          key={box + i}
          sig={[s.m.id, look, tint, s.m.kind, s.m.tag, s.m.busy, s.m.open, s.m.names, s.m.count || '', s.m.stop ? s.m.stop.n + (s.m.stop.done ? 'd' : '') : ''].join(':')}
          m={s.m}
          on={s.on}
          compact={box === 'small'}
          tint={tint}
          onPick={onPick}
        />
      )))}
    </RNMapView>
    {radarOn && geom ? (
      // Keyed on the picture: new blips make a fresh radar (new value, new nodes) rather than re-wiring the animated
      // nodes of one whose loop is running on the native side, which can close the app on Android.
      <Radar key={geom.key + ring} centre={geom.c} r={geom.r} blips={geom.blips} active={shown} tint={ring} />
    ) : null}
    {radarOn && geom && p.onRadius ? <EdgeHandle c={geom.c} r={geom.r} km={p.radiusKm} tint={ring} onDone={(k) => p.onRadius && p.onRadius(roundKm(k))} /> : null}
    </View>
  );
}

const CELL_W = 116, TOP = 24, DISC = 40, BOTTOM = 24, SMALL = 48, HALO = 48, PIN = 36;
const GLOW_RINGS: [number, number][] = [[48, 0.12], [45, 0.16], [42, 0.24]];   // size, strength: the glow fades out from the ring
const styles = themed(() => StyleSheet.create({
  map: { flex: 1 },
  groupText: { fontFamily: F.bodyBold, fontSize: 14, includeFontPadding: false },
  groupTextSmall: { fontSize: 11 },
  edgeLabel: { position: 'absolute', width: 80, textAlign: 'center', fontFamily: F.bodyBold, fontSize: 13, color: C.fg, backgroundColor: fade(C.dark ? C.bg : '#FFFFFF', 0.9), borderWidth: 1.5, borderRadius: 10, overflow: 'hidden', paddingVertical: 3 },
  flash: { position: 'absolute', width: HALO, height: HALO, alignItems: 'center', justifyContent: 'center' },
  // The bubble is centred in a fixed box so the marker's anchor (0.5, 0.5) sits on the middle of the round icon.
  cell: { width: CELL_W, height: TOP + DISC + BOTTOM, alignItems: 'center' },
  small: { width: SMALL, height: SMALL + 4, alignItems: 'center', paddingTop: (SMALL - DISC) / 2 },
  pinCell: { width: CELL_W, height: TOP + DISC + BOTTOM + 8, alignItems: 'center' },
  pinBottom: { height: BOTTOM + 8, justifyContent: 'flex-end', alignItems: 'center' },
  // The pin: a square with three round corners turned 45 degrees, so the sharp corner points down at the venue.
  head: { width: DISC, height: DISC, alignItems: 'center', justifyContent: 'center' },
  drop: { position: 'absolute', top: (DISC - PIN) / 2, left: (DISC - PIN) / 2, width: PIN, height: PIN, borderTopLeftRadius: PIN / 2, borderTopRightRadius: PIN / 2, borderBottomRightRadius: PIN / 2, borderBottomLeftRadius: 0, borderWidth: 2.5, transform: [{ rotate: '-45deg' }] },
  glow: { position: 'absolute' },
  // A soft ring of the status colour round each icon, the flat version of the dock lights' glow (no shadows: they draw differently per phone).
  halo: { position: 'absolute' },
  haloAt: { position: 'absolute', left: CELL_W / 2 - HALO / 2, width: HALO, height: HALO },
  top: { height: TOP, justifyContent: 'flex-end', alignItems: 'center' },
  bottom: { height: BOTTOM, justifyContent: 'flex-start', alignItems: 'center' },
  tag: { fontFamily: F.bodyBold, fontSize: 10, color: C.ink,  paddingVertical: 1, paddingHorizontal: 6, borderRadius: 8, overflow: 'hidden', maxWidth: CELL_W },
  badge: { position: 'absolute', right: -1, top: -1, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: C.dark ? C.bg : '#fff' },
  name: { fontFamily: F.bodyBold, fontSize: 11, color: C.fg, backgroundColor: fade(C.dark ? C.bg : '#FFFFFF', 0.85), paddingVertical: 1, paddingHorizontal: 6, borderRadius: 8, overflow: 'hidden', maxWidth: CELL_W, marginTop: 2 },
  stop: { width: 34, height: 34, borderRadius: 17, backgroundColor: BLUE, borderWidth: 2, borderColor: '#fff', alignItems: 'center', justifyContent: 'center', marginTop: TOP + 3 },
  stopDone: { backgroundColor: C.surface2 },
  stopText: { fontFamily: F.display, fontSize: 15, color: C.ink },
  youOuter: { width: 44, height: 44, borderRadius: 22, backgroundColor: fade(BLUE, 0.25), alignItems: 'center', justifyContent: 'center' },
  youDot: { width: 16, height: 16, borderRadius: 8, backgroundColor: BLUE, borderWidth: 3, borderColor: '#fff' },
  me: { width: DISC, height: DISC, borderRadius: DISC / 2, backgroundColor: C.dark ? C.bg : '#fff', borderWidth: 2.5, alignItems: 'center', justifyContent: 'center' },
  mePhoto: { width: DISC - 5, height: DISC - 5, borderRadius: (DISC - 5) / 2 },
  meText: { fontFamily: F.display, fontSize: 16, color: C.ink },
  meLabel: { fontFamily: F.bodyBold, fontSize: 11, backgroundColor: fade(C.dark ? C.bg : '#FFFFFF', 0.85), borderWidth: 1, paddingVertical: 1, paddingHorizontal: 8, borderRadius: 8, overflow: 'hidden' }
}));

export type { LatLng };
