// A status colour drawn as a real light (Sarah, 2026-12-07: "vibrant like a light"): a bright, almost white centre
// fading out to the full colour and a slightly deeper rim, with the colour's own glow around it. Used by the Home switch
// and the bottom bar's status pop-up.
import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';

const mix = (hex: string, to: string, t: number) => {
  const a = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), b = [1, 3, 5].map((i) => parseInt(to.slice(i, i + 2), 16));
  return '#' + a.map((x, i) => Math.round(x + (b[i] - x) * t).toString(16).padStart(2, '0')).join('');
};

export default function GlowLight({ colour, size, glow = 12, style }: { colour: string; size: number; glow?: number; style?: StyleProp<ViewStyle> }) {
  const id = 'gl' + colour.slice(1);
  return (
    <View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: colour, shadowColor: colour, shadowOpacity: 1, shadowRadius: glow,
      shadowOffset: { width: 0, height: 0 }, elevation: Math.min(16, Math.round(glow * 0.7)) }, style]}>
      <Svg width={size} height={size}>
        <Defs>
          <RadialGradient id={id} cx="50%" cy="45%" r="50%">
            <Stop offset="0" stopColor={mix(colour, '#ffffff', 0.55)} />
            <Stop offset="0.55" stopColor={colour} />
            <Stop offset="1" stopColor={mix(colour, '#000000', 0.15)} />
          </RadialGradient>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={'url(#' + id + ')'} />
      </Svg>
    </View>
  );
}
