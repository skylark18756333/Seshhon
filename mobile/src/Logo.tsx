// The Cruzy logo at the top: "cruzy" in Baloo 2 ExtraBold, then a chat bubble whose three typing dots are the status lights,
// red, amber and green from left to right (Sarah picked the chat bubble look on 2026-11-29, mock-up
// https://claude.ai/artifact/6xPnNcZxBnx7ja1gNwdmET). Signed in, your own light is lit and glows, and the other two are dimmed.
// Tapping a light changes your status; tapping the word goes Home.
import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { Colour } from './api';
import { C, COLOURS, F, LABELS, themed } from './theme';

const LIGHTS: Colour[] = ['off', 'thinking', 'on'];

function Light({ c, status, onPick }: { c: Colour; status?: Colour; onPick?: (c: Colour) => void }) {
  const lit = true;   // all three stay bright, as on the mock-up; your own one grows and glows
  const grow = useRef(new Animated.Value(c === status ? 1 : 0)).current;
  useEffect(() => {
    Animated.spring(grow, { toValue: c === status ? 1 : 0, useNativeDriver: false, friction: 6, tension: 120 }).start();
  }, [c, status, grow]);
  const dot = (
    <View style={styles.slot}>
      <Animated.View style={[styles.dot, { backgroundColor: COLOURS[c], shadowColor: COLOURS[c], opacity: lit ? 1 : 0.4 },
        c === status && styles.glow, { transform: [{ scale: grow.interpolate({ inputRange: [0, 1], outputRange: [1, 1.3] }) }] }]} />
    </View>
  );
  if (!onPick) return dot;
  return (
    <Pressable onPress={() => onPick(c)} accessibilityRole="button" accessibilityState={{ selected: c === status }}
      accessibilityLabel={'Switch to ' + LABELS[c]} hitSlop={6}>
      {dot}
    </Pressable>
  );
}

// The chat bubble from the mock-up, drawn in a 76 x 62 box: a rounded bubble with its tail at the bottom left.
const BUBBLE = 'M24 4 h28 a21 21 0 0 1 0 42 h-14 l-14 12 v-12 a21 21 0 0 1 0 -42z';
const BW = 70, BH = 57;

export default function Logo({ status, onPick, onHome }: { status?: Colour; onPick?: (c: Colour) => void; onHome?: () => void }) {
  const word = <Text style={styles.word} accessibilityLabel="Cruzy">cruzy</Text>;
  return (
    <View style={styles.logo}>
      {onHome ? (
        <Pressable onPress={onHome} accessibilityRole="button" accessibilityLabel="Cruzy, Home" testID="logo-home">{word}</Pressable>
      ) : word}
      <View style={styles.bubble}>
        <Svg width={BW} height={BH} viewBox="0 0 76 62" style={StyleSheet.absoluteFill}>
          {C.logoGlow !== 'rgba(17, 17, 20, 0)' ? <Path d={BUBBLE} fill="none" stroke={C.logoBubble} strokeOpacity={0.3} strokeWidth={9} strokeLinejoin="round" /> : null}
          <Path d={BUBBLE} fill="none" stroke={C.logoBubble} strokeWidth={4.5} strokeLinejoin="round" />
        </Svg>
        <View style={styles.lights}>
          {LIGHTS.map((c) => <Light key={c} c={c} status={status} onPick={onPick} />)}
        </View>
      </View>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  logo: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 12 },
  word: { fontFamily: F.logo, fontSize: 32, lineHeight: 38, letterSpacing: -0.4, color: C.logo, includeFontPadding: false,
    textShadowColor: C.logoGlow, textShadowRadius: 10, textShadowOffset: { width: 0, height: 0 } },
  bubble: { width: BW, height: BH, marginTop: 8 },
  lights: { position: 'absolute', left: 0, right: 0, top: (25 / 62) * BH - 8, flexDirection: 'row', justifyContent: 'center' },
  slot: { width: 14, height: 16, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 10, height: 10, borderRadius: 5 },
  glow: { shadowOpacity: 0.95, shadowRadius: 7, shadowOffset: { width: 0, height: 0 }, elevation: 4 }
}));
