// The Cruzy logo at the top: "CRUZY" in spaced Montserrat ExtraBold caps (the app's own heading font) over a glowing
// red, amber, green status strip (Sarah's pick 2026-12-13, "3 Status bar" on logo-official-options.png: more official,
// less girly, matches the app). Signed in, your own bar is lit and glowing and the other two are dimmed.
// Tapping a bar changes your status; tapping the word goes Home.
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import type { Colour } from './api';
import { C, COLOURS, LABELS } from './theme';
import { useMyLight } from './myLight';
import { darkLamp } from './Lamp';

const LIGHTS: Colour[] = ['off', 'thinking', 'on'];

function Bar({ c, status, onPick, h }: { c: Colour; status?: Colour; onPick?: (c: Colour) => void; h: number }) {
  const lit = !status || c === status;
  const bar = (
    // Style G (Sarah, 2026-12-18): unlit bars are flat dark versions of their colour, like an unlit traffic light.
    <View style={{ height: h, borderRadius: h / 2, backgroundColor: lit ? COLOURS[c] : darkLamp(COLOURS[c]),
      shadowColor: COLOURS[c], shadowOpacity: C.dark && lit ? 1 : 0, shadowRadius: c === status ? 10 : 5, shadowOffset: { width: 0, height: 0 },
      elevation: C.dark && lit ? 4 : 0 }} />
  );
  if (!onPick) return <View style={{ flex: 1 }} pointerEvents="none">{bar}</View>;
  return (
    <Pressable style={{ flex: 1, paddingVertical: 6, marginVertical: -6 }} onPress={() => onPick(c)} accessibilityRole="button"
      accessibilityState={{ selected: c === status }} accessibilityLabel={'Switch to ' + LABELS[c]} hitSlop={4}>
      {bar}
    </Pressable>
  );
}

export default function Logo({ status: saved, onPick, onHome, height = 46, center }: { status?: Colour; onPick?: (c: Colour) => void; onHome?: () => void; height?: number; center?: boolean }) {
  const status = useMyLight(saved) || undefined;
  const size = Math.round(height * 0.6), space = Math.round(size * 0.14), bar = Math.max(3, Math.round(height * 0.1));
  const glow = C.dark;
  const word = (
    <Text accessibilityLabel="Cruzy" allowFontScaling={false}
      style={{ fontFamily: 'Montserrat-ExtraBold', fontSize: size, lineHeight: Math.round(size * 1.1), letterSpacing: space,
        marginRight: -space, color: C.logo, includeFontPadding: false,
        textShadowColor: glow ? C.logoGlow : 'transparent', textShadowRadius: glow ? 10 : 0, textShadowOffset: { width: 0, height: 0 } }}>
      CRUZY
    </Text>
  );
  return (
    <View style={{ height, justifyContent: 'center', alignSelf: center ? 'center' : 'flex-start' }}>
      {onHome ? (
        <Pressable onPress={onHome} accessibilityRole="button" accessibilityLabel="Cruzy, Home" testID="logo-home">{word}</Pressable>
      ) : word}
      <View style={{ flexDirection: 'row', gap: Math.max(3, Math.round(bar * 1.1)), marginTop: Math.round(bar * 0.8) }}>
        {LIGHTS.map((c) => <Bar key={c} c={c} status={status} onPick={onPick} h={bar} />)}
      </View>
    </View>
  );
}
