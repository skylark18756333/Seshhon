// One status light, the same everywhere (Home switch, dock, dock pop-up). Sarah's pick 2026-12-18, style G "flat
// solid" with more glow on the active one: like a traffic light, only your colour is on. It is a flat, solid dot
// with a strong glow round it. The other two are flat, dark versions of their colour with no glow at all.
import React from 'react';
import { View } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';

export const darkLamp = (hex: string, t = 0.74) =>
  '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - t)).toString(16).padStart(2, '0')).join('');

// size: the solid dot. The glow reaches GLOW times further out, so the box is bigger than the dot when it's on.
export const GLOW = 2.8;
// Just the glow round a lit light, with no dot: the Home switch fades one of these in per colour as its light slides.
export function LampGlow({ colour, size }: { colour: string; size: number }) {
  const box = Math.round(size * GLOW), r = box / 2, c = size / box;
  const id = 'glow' + colour.slice(1) + size;
  return (
    <Svg width={box} height={box} pointerEvents="none">
      <Defs>
        <RadialGradient id={id} cx="50%" cy="50%" r="50%">
          <Stop offset={c * 0.9} stopColor={colour} stopOpacity={0.85} />
          <Stop offset={c + (1 - c) * 0.25} stopColor={colour} stopOpacity={0.5} />
          <Stop offset={c + (1 - c) * 0.6} stopColor={colour} stopOpacity={0.18} />
          <Stop offset="1" stopColor={colour} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Circle cx={r} cy={r} r={r} fill={'url(#' + id + ')'} />
    </Svg>
  );
}

export default function Lamp({ colour, on, size }: { colour: string; on: boolean; size: number }) {
  if (!on) return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: darkLamp(colour) }} />;
  const box = Math.round(size * GLOW), r = box / 2, c = size / box;   // c: where the dot ends, as a share of the glow
  const id = 'lamp' + colour.slice(1) + size;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={box} height={box} style={{ position: 'absolute' }} pointerEvents="none">
        <Defs>
          <RadialGradient id={id} cx="50%" cy="50%" r="50%">
            <Stop offset={c} stopColor={colour} stopOpacity={0.85} />
            <Stop offset={c + (1 - c) * 0.25} stopColor={colour} stopOpacity={0.5} />
            <Stop offset={c + (1 - c) * 0.6} stopColor={colour} stopOpacity={0.18} />
            <Stop offset="1" stopColor={colour} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={r} cy={r} r={r} fill={'url(#' + id + ')'} />
        <Circle cx={r} cy={r} r={size / 2} fill={colour} />
      </Svg>
    </View>
  );
}
