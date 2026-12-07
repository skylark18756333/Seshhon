// The Cruzy logo at the top: "Cruzy" in a sixties sign-writer script (Yellowtail) with a bigger "Cr", and the three status
// lights sitting over u, z and y: red, amber, green (Sarah's pick 2026-12-07, mock-up logo-fonts-v7.png, option 7).
// The word is a drawn path (logoPath.ts) so it looks the same on every phone. Signed in, your own light grows and glows.
// Tapping a light changes your status; tapping the word goes Home.
import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { Colour } from './api';
import { C, COLOURS, LABELS, themed } from './theme';
import { LOGO_D, LOGO_DOTS, LOGO_H, LOGO_W } from './logoPath';

const LIGHTS: Colour[] = ['off', 'thinking', 'on'];

function Light({ c, status, onPick, size, x, y }: { c: Colour; status?: Colour; onPick?: (c: Colour) => void; size: number; x: number; y: number }) {
  const grow = useRef(new Animated.Value(c === status ? 1 : 0)).current;
  useEffect(() => {
    Animated.spring(grow, { toValue: c === status ? 1 : 0, useNativeDriver: false, friction: 6, tension: 120 }).start();
  }, [c, status, grow]);
  const slot = size * 2.2;
  const dot = (
    <View style={[styles.slot, { width: slot, height: slot }]}>
      <Animated.View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: COLOURS[c], shadowColor: COLOURS[c] },
        C.dark ? styles.glow : null, c === status && styles.lit, { transform: [{ scale: grow.interpolate({ inputRange: [0, 1], outputRange: [1, 1.3] }) }] }]} />
    </View>
  );
  const at = { position: 'absolute' as const, left: x - slot / 2, top: y - slot / 2 };
  if (!onPick) return <View style={at} pointerEvents="none">{dot}</View>;
  return (
    <Pressable style={at} onPress={() => onPick(c)} accessibilityRole="button" accessibilityState={{ selected: c === status }}
      accessibilityLabel={'Switch to ' + LABELS[c]} hitSlop={4}>
      {dot}
    </Pressable>
  );
}

export default function Logo({ status, onPick, onHome, height = 46 }: { status?: Colour; onPick?: (c: Colour) => void; onHome?: () => void; height?: number }) {
  const k = height / LOGO_H, w = LOGO_W * k;
  const glow = C.logoGlow !== 'rgba(17, 17, 20, 0)';
  const word = (
    <Svg width={w} height={height} viewBox={'0 0 ' + LOGO_W + ' ' + LOGO_H} accessibilityLabel="Cruzy">
      {glow ? <Path d={LOGO_D} fill="none" stroke={C.logoGlow} strokeOpacity={0.25} strokeWidth={10} strokeLinejoin="round" /> : null}
      {glow ? <Path d={LOGO_D} fill="none" stroke={C.logoGlow} strokeOpacity={0.6} strokeWidth={4} strokeLinejoin="round" /> : null}
      <Path d={LOGO_D} fill={C.logo} />
    </Svg>
  );
  return (
    <View style={{ width: w, height }}>
      {onHome ? (
        <Pressable onPress={onHome} accessibilityRole="button" accessibilityLabel="Cruzy, Home" testID="logo-home">{word}</Pressable>
      ) : word}
      {LIGHTS.map((c, i) => <Light key={c} c={c} status={status} onPick={onPick} size={LOGO_DOTS.r * 2 * k} x={LOGO_DOTS.cx[i] * k} y={LOGO_DOTS.cy * k} />)}
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  slot: { alignItems: 'center', justifyContent: 'center' },
  glow: { shadowOpacity: 0.8, shadowRadius: 5, shadowOffset: { width: 0, height: 0 }, elevation: 3 },
  lit: { shadowOpacity: 0.95, shadowRadius: 8, shadowOffset: { width: 0, height: 0 }, elevation: 5 }
}));
