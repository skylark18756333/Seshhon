// The Cruzy logo at the top: "cruzy" in Baloo 2 ExtraBold, then a chat bubble whose three typing dots are the status lights,
// red, amber and green from left to right (Sarah picked the chat bubble look on 2026-11-29, mock-up
// https://claude.ai/artifact/6xPnNcZxBnx7ja1gNwdmET). Signed in, your own light is lit and glows, and the other two are dimmed.
// Tapping a light changes your status; tapping the word goes Home.
import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Colour } from './api';
import { C, COLOURS, F, LABELS, themed } from './theme';

const LIGHTS: Colour[] = ['off', 'thinking', 'on'];

function Light({ c, status, onPick }: { c: Colour; status?: Colour; onPick?: (c: Colour) => void }) {
  const lit = !status || c === status;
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

export default function Logo({ status, onPick, onHome }: { status?: Colour; onPick?: (c: Colour) => void; onHome?: () => void }) {
  const word = <Text style={styles.word} accessibilityLabel="Cruzy">cruzy</Text>;
  return (
    <View style={styles.logo}>
      {onHome ? (
        <Pressable onPress={onHome} accessibilityRole="button" accessibilityLabel="Cruzy, Home" testID="logo-home">{word}</Pressable>
      ) : word}
      <View style={styles.bubbleWrap}>
        <View style={styles.bubble}>
          {LIGHTS.map((c) => <Light key={c} c={c} status={status} onPick={onPick} />)}
        </View>
        <View style={styles.tail} />
      </View>
    </View>
  );
}

const styles = themed(() => StyleSheet.create({
  logo: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 12 },
  word: { fontFamily: F.logo, fontSize: 32, lineHeight: 38, letterSpacing: -0.4, color: C.logo, includeFontPadding: false,
    textShadowColor: C.logoGlow, textShadowRadius: 10, textShadowOffset: { width: 0, height: 0 } },
  bubbleWrap: { position: 'relative', marginBottom: 6 },
  bubble: { flexDirection: 'row', alignItems: 'center', gap: 1, paddingHorizontal: 5, height: 28, borderRadius: 14,
    borderWidth: 2.5, borderColor: C.logo, shadowColor: C.logoGlow, shadowOpacity: 1, shadowRadius: 6, shadowOffset: { width: 0, height: 0 } },
  // The bubble's tail: a short stroke down and to the left from the bottom of the bubble.
  tail: { position: 'absolute', left: 6, bottom: -6, width: 2.5, height: 9, borderRadius: 2, backgroundColor: C.logo,
    transform: [{ rotate: '35deg' }] },
  slot: { width: 16, height: 16, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 11, height: 11, borderRadius: 5.5 },
  glow: { shadowOpacity: 0.95, shadowRadius: 7, shadowOffset: { width: 0, height: 0 }, elevation: 4 }
}));
