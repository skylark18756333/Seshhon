// The browser build of the map. react-native-maps can't draw a map on the web, so:
// - on the website (cruzy.au/app/, which loads Leaflet from /vendor/leaflet first) it is a real Leaflet map with the
//   same pins, radar circle, Me spot and Sesh Map route as the phone's Google map (LeafletMap below);
// - in the browser test (tools/live/native.mjs, no Leaflet) it lists the very same markers, circle and stops as text
//   and buttons the test can read and tap.
import { MAP_CENTRE } from './config';
import React, { useEffect, useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { MapView } from './mapShared';
import { C, F, currentLook, fade, themed } from './theme';

const leaflet = (): any => (typeof window !== 'undefined' ? (window as any).L : null);

export default function NativeMap(p: MapView) {
  if (leaflet()) return <LeafletMap {...p} />;
  return <TestMap {...p} />;
}

const GLYPH: Record<string, string> = { fork: '\u{1F374}', cafe: '\u2615', venues: '\u{1F378}', pub: '\u{1F37A}', events: '\u{1F3B5}', mic: '\u{1F3A4}', film: '\u{1F3AC}', dice: '\u{1F3B2}' };
const escHtml = (t: string) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);

function LeafletMap(p: MapView) {
  const box = useRef<any>(null);
  const map = useRef<any>(null);
  const layer = useRef<any>(null);
  const cb = useRef(p);
  cb.current = p;
  const tint = p.tint || C.on;
  const dark = currentLook() !== 'day';

  useEffect(() => {
    const L = leaflet();
    if (!L || !box.current) return;
    const m = L.map(box.current, { zoomControl: false, attributionControl: true, doubleClickZoom: false }).setView(p.centre, 13);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(m);
    m.on('dblclick contextmenu', (e: any) => cb.current.onMapPress([e.latlng.lat, e.latlng.lng]));
    m.on('click', () => cb.current.onMapTap && cb.current.onMapTap());
    m.on('zoomend', () => cb.current.onZoom(m.getZoom() >= 15));
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    const fix = setTimeout(() => m.invalidateSize(), 200);
    return () => { clearTimeout(fix); m.remove(); map.current = null; };
  }, []);

  // Pins, circle, Me and the route, drawn again whenever they change.
  useEffect(() => {
    const L = leaflet(), m = map.current, g = layer.current;
    if (!L || !m || !g) return;
    g.clearLayers();
    if (p.chosen) {
      L.circle(p.centre, { radius: p.radiusKm * 1000, color: tint, weight: 2.5, fillColor: tint, fillOpacity: 0.08 }).addTo(g);
      L.circle(p.centre, { radius: p.radiusKm * 1000, color: fade(tint, 0.25), weight: 14, fill: false, interactive: false }).addTo(g);
      const me = p.mine
        ? `<div class="cz-me" style="border-color:${tint};color:${tint}">${p.mePhoto ? `<img src="${escHtml(p.mePhoto)}" alt="">` : escHtml((p.meName || 'Me').trim().charAt(0).toUpperCase())}</div><div class="cz-me-label" style="color:${tint}">Me</div>`
        : `<div class="cz-spot" style="background:${tint}"></div>`;
      L.marker(p.centre, { icon: L.divIcon({ className: 'cz-pin', html: me, iconSize: [44, 56], iconAnchor: [22, 22] }), interactive: false, keyboard: false }).addTo(g);
    }
    if (p.route.length >= 2) L.polyline(p.route, { color: tint, weight: 4, dashArray: '1 10', lineCap: 'round' }).addTo(g);
    for (const v of p.markers) {
      const colour = v.kind === 'far' ? '#6B7080' : v.kind === 'mid' ? '#F5C542' : tint;
      const inner = v.stop ? `<b>${v.stop.n}</b>` : GLYPH[v.glyph] || GLYPH.venues;
      const html = `<div class="cz-venue${v.kind === 'goal' ? ' goal' : ''}${v.kind === 'far' ? ' far' : ''}${v.stop && v.stop.done ? ' done' : ''}" style="background:${colour};box-shadow:0 0 ${v.busy ? 8 + v.busy * 6 : 8}px ${fade(colour, 0.7)}">${inner}</div>` +
        (v.names || v.kind === 'goal' ? `<div class="cz-name">${escHtml(v.name)}</div>` : '') +
        (v.tag && v.kind !== 'far' ? `<div class="cz-tag" style="background:${tint}">${escHtml(v.tag)}</div>` : '');
      const mk = L.marker(v.at, { icon: L.divIcon({ className: 'cz-pin', html, iconSize: [34, 34], iconAnchor: [17, 17] }), title: v.name, keyboard: true, zIndexOffset: v.kind === 'goal' ? 1000 : v.kind === 'far' ? -100 : 0 });
      mk.on('click', () => cb.current.onPick(v.id));
      mk.addTo(g);
    }
  }, [p.markers, p.route, p.chosen, p.centre[0], p.centre[1], p.radiusKm, p.mine, p.mePhoto, tint]);

  useEffect(() => {
    const L = leaflet(), m = map.current;
    if (!L || !m || !p.fit.coords.length) return;
    if (p.fit.coords.length === 1) m.setView(p.fit.coords[0], Math.max(m.getZoom(), 15));
    else m.fitBounds(L.latLngBounds(p.fit.coords), { paddingTopLeft: [30, (p.pad?.top || 0) + 30], paddingBottomRight: [30, (p.pad?.bottom || 0) + 30] });
  }, [p.fit.key]);
  useEffect(() => {
    const m = map.current;
    if (m && p.focus) m.setView(p.focus.at, Math.max(m.getZoom(), 15));
  }, [p.focus && p.focus.key]);
  // A new spot with nothing to fit: show the whole circle.
  useEffect(() => {
    const L = leaflet(), m = map.current;
    if (!L || !m || !p.chosen) return;
    m.fitBounds(L.circle(p.centre, { radius: p.radiusKm * 1000 }).addTo(m).getBounds(), { paddingTopLeft: [10, (p.pad?.top || 0)], paddingBottomRight: [10, (p.pad?.bottom || 0)] });
    m.eachLayer((l: any) => { if (l instanceof L.Circle && !layer.current.hasLayer(l)) m.removeLayer(l); });
  }, [p.chosen, p.centre[0], p.centre[1], p.radiusKm]);

  return (
    <View style={[styles.fill, { backgroundColor: dark ? '#14161c' : '#ECE9E3' }]} accessibilityLabel="Map of venues">
      <View ref={box} style={styles.fill} {...({ dataSet: { look: dark ? 'dark' : 'day' } } as any)} />
    </View>
  );
}

function TestMap(p: MapView) {
  return (
    <View style={styles.box} testID="map-stub" accessibilityLabel="Map of venues (browser stand-in)">
      <Pressable testID="map-tap" onPress={() => p.onMapPress(MAP_CENTRE)} style={styles.tap} accessibilityRole="button" accessibilityLabel="Tap the map at the city centre">
        <Text style={styles.small}>Tap the map (city centre)</Text>
      </Pressable>
      <Text testID="map-circle" style={styles.small}>
        {p.chosen ? `circle ${p.radiusKm} km at ${p.centre[0].toFixed(4)},${p.centre[1].toFixed(4)}${p.mine ? ' (me)' : ''}` : 'no circle'}
      </Text>
      {p.chosen && p.mine ? <Text testID="map-me" style={styles.small}>Me: {p.meName}</Text> : null}
      <Text testID="map-route" style={styles.small}>{p.route.length >= 2 ? `route of ${p.route.length} stops` : 'no route'}</Text>
      <ScrollView contentContainerStyle={styles.list}>
        {p.markers.map((m) => (
          <Pressable key={m.id} testID={'marker-' + m.id} onPress={() => p.onPick(m.id)} accessibilityRole="button" accessibilityLabel={m.name}
            style={[styles.marker, m.kind === 'goal' && styles.goal, m.stop ? styles.stop : null, m.busy ? { borderColor: C.off } : null]}>
            <Text style={styles.name}>{m.stop ? m.stop.n + '. ' : ''}{m.name}</Text>
            <Text style={styles.small}>
              {[m.kind, m.glyph, m.tag, m.busy ? 'busy-' + m.busy : '', m.open === null ? '' : m.open ? 'open' : 'shut', m.stop && m.stop.done ? 'done' : ''].filter(Boolean).join(' | ')}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  fill: { flex: 1, alignSelf: 'stretch' },
  // The Map tab floats its controls over the top and its cards over the bottom of the map, so the stand-in keeps
  // its own buttons in the middle where they can be tapped.
  box: { flex: 1, backgroundColor: '#1d2230', padding: 10, paddingTop: 232, paddingBottom: 190, gap: 6, overflow: 'hidden' },
  tap: { alignSelf: 'flex-start', paddingVertical: 4, paddingHorizontal: 10, borderRadius: 12, borderWidth: 1, borderColor: C.line },
  list: { gap: 6 },
  marker: { padding: 8, borderRadius: 12, borderWidth: 2, borderColor: C.line, backgroundColor: C.surface },
  goal: { borderColor: '#FF4757' },
  stop: { backgroundColor: C.surface2 },
  name: { fontFamily: F.bodyBold, fontSize: 14, color: C.fg },
  small: { fontFamily: F.body, fontSize: 12, color: C.muted }
}));
