// The small map on a venue's or event's page: Google's "lite mode" picture of the spot (one still image, no panning),
// which is cheap to draw and can't lag the page. It is the Cruzy map, the same as the Map tab's: the themed map style
// (dark in Neon Night and Midnight Pop, pale in Daylight) and the Cruzy pin in your status colour with the venue's icon
// (Sarah, 2026-12-15). Tapping it opens directions.
import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet } from 'react-native';
import RNMapView, { Marker, PROVIDER_GOOGLE } from 'react-native-maps';
import { venueGlyph, type MapMarker } from './mapShared';
import { Bubble, CELL_TIP, DARK_STYLE, LIGHT_STYLE } from './NativeMap';

// icon: drawn in the pin instead of the venue icon (an event page passes its kind's icon, so a museum isn't a cocktail glass).
export default function VenueMap({ at, dark, pin, kind, icon, onPress }: { at: [number, number]; dark: boolean; pin: string; kind?: string | null; icon?: React.ReactNode; onPress: () => void }) {
  // One marker, made once with a fixed key and never taken away (Android leaves removed custom markers behind as red
  // pins). It tracks its view for a moment so the custom pin is drawn, then freezes.
  const [track, setTrack] = useState(true);
  useEffect(() => { setTrack(true); const t = setTimeout(() => setTrack(false), 800); return () => clearTimeout(t); }, [pin, dark, kind]);
  const m: MapMarker = { id: 'spot', at, name: '', kind: 'goal', glyph: venueGlyph(kind), tag: '', busy: 0, open: null, names: false, stop: null, art: icon };
  return (
    <RNMapView
      provider={PROVIDER_GOOGLE}
      liteMode
      style={StyleSheet.absoluteFill}
      initialRegion={{ latitude: at[0], longitude: at[1], latitudeDelta: 0.006, longitudeDelta: 0.006 }}
      customMapStyle={Platform.OS === 'android' ? (dark ? DARK_STYLE : LIGHT_STYLE) : undefined}
      scrollEnabled={false} zoomEnabled={false} rotateEnabled={false} pitchEnabled={false}
      toolbarEnabled={false}
      onPress={onPress}
    >
      <Marker key="spot" coordinate={{ latitude: at[0], longitude: at[1] }} anchor={CELL_TIP} tracksViewChanges={track} onPress={onPress}>
        <Bubble m={m} compact={false} tint={pin} />
      </Marker>
    </RNMapView>
  );
}
