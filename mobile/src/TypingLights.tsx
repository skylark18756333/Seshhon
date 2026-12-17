// The Cruzy speech bubble with its three lights, shown while a friend types. The same bubble is used in friend chats
// and catch-up chats (Sarah, 2026-12-14: "make them match"). The lights take turns, red, amber, green, round and
// round, each one cross-fading into the next, and the bubble's outline glows in whichever is lit.
//
// Glitch fix (2026-12-14): only opacity is animated, on plain views with no shadow or elevation. Android redraws an
// elevation shadow on every frame of a native opacity animation, which made the old lights flicker and show grey
// squares. The glow is now a soft, see-through circle behind each light. The loop is seamless: every light's value at
// the end of a cycle equals its value at the start, so nothing jumps when it wraps round.
import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import type { Colour } from './api';
import { C, COLOURS, F, fade, themed } from './theme';

const LIGHTS: Colour[] = ['off', 'thinking', 'on'];
const STEP_MS = 480;

// mine: your own dots while you type, shown as just the three lights with no bubble (Sarah, 2026-11-04).
export default function TypingLights({ size = 1, mine }: { size?: number; mine?: boolean }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    t.setValue(0);
    const loop = Animated.loop(Animated.timing(t, { toValue: 3, duration: STEP_MS * 3, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [t]);
  const lit = useMemo(() => LIGHTS.map((_, i) => litFor(t, i)), [t]);
  return (
    <View style={[styles.bubble, mine && styles.bare, size !== 1 && { transform: [{ scale: size }] }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {mine ? null : LIGHTS.map((k, i) => (
        <Animated.View key={'o' + k} pointerEvents="none" style={[styles.outline, { borderColor: COLOURS[k], opacity: lit[i] }]} />
      ))}
      {LIGHTS.map((k, i) => (
        <View key={k} style={styles.slot}>
          <Animated.View style={[styles.halo, { backgroundColor: fade(COLOURS[k], C.dark ? 0.35 : 0.25), opacity: lit[i] }]} />
          <View style={[styles.dot, { backgroundColor: COLOURS[k] }]} />
          <Animated.View style={[styles.core, { backgroundColor: COLOURS[k], opacity: lit[i] }]}>
            <View style={styles.shine} />
          </Animated.View>
        </View>
      ))}
    </View>
  );
}

// The friend's bubble with "Mia is typing..." beside it: one row, the same in friend chats and catch-up chats.
export function TypingRow({ line, testID }: { line: string; testID?: string }) {
  return (
    <View style={styles.row} accessibilityLabel={line} testID={testID}>
      <TypingLights />
      <Text style={styles.line} numberOfLines={1}>{line}</Text>
    </View>
  );
}

// Your own lights while you type, on the right.
export function MyTypingRow({ testID }: { testID?: string }) {
  return (
    <View style={[styles.row, styles.mineRow]} accessibilityLabel="You're typing" testID={testID}>
      <TypingLights mine />
    </View>
  );
}

// Light i is fully lit through most of step i (i to i+1) and cross-fades with its neighbours at each edge.
// Values at 0 and 3 match for every light, so the loop wraps without a jump.
const FADE = 0.28;
function litFor(t: Animated.Value, i: number) {
  if (i === 0) return t.interpolate({ inputRange: [0, 1 - FADE, 1, 3 - FADE, 3], outputRange: [1, 1, 0, 0, 1] });
  return t.interpolate({ inputRange: [0, i - FADE, i, i + 1 - FADE, i + 1, 3], outputRange: [0, 0, 1, 1, 0, 0] });
}

const styles = themed(() => StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', minHeight: 34 },
  mineRow: { alignSelf: 'flex-end' },
  line: { fontFamily: F.body, fontSize: 13, lineHeight: 18, color: C.muted, flexShrink: 1 },
  bubble: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 18, borderBottomLeftRadius: 6,
    borderWidth: 1.5, borderColor: C.line, backgroundColor: C.surface2 },
  outline: { position: 'absolute', top: -1.5, left: -1.5, right: -1.5, bottom: -1.5, borderRadius: 18, borderBottomLeftRadius: 6, borderWidth: 1.5 },
  bare: { borderWidth: 0, backgroundColor: 'transparent', paddingHorizontal: 4 },
  slot: { width: 16, height: 16, alignItems: 'center', justifyContent: 'center' },
  halo: { position: 'absolute', width: 16, height: 16, borderRadius: 8 },
  dot: { position: 'absolute', width: 8, height: 8, borderRadius: 4, opacity: 0.3 },
  core: { width: 10, height: 10, borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
  shine: { width: 4, height: 4, borderRadius: 2, marginTop: -1, backgroundColor: 'rgba(255, 255, 255, 0.55)' }
}));
