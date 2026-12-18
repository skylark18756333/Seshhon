// Badges in the "Sci-fi hologram" style (Sarah picked it 2026-12-18, replacing the gem style).
// Smoked glass hexagon with a dashed rim in the badge's own colour, faint scan lines, and a bright artist-drawn
// space picture (holoArt.ts, Game Icons, CC BY 3.0) with a light core and a soft colour glow. Locked badges are dim
// with a ring that fills up as you get closer and a lock. Pictures never show drinks or venues.
import React from 'react';
import { View } from 'react-native';
import Svg, { Circle, Defs, G, LinearGradient, Path, Stop } from 'react-native-svg';
import { C } from './theme';
import { HOLO_ART } from './holoArt';

const HEX = 'M0-22L19-11V11L0 22-19 11-19-11Z';
// Mix a colour towards white so the picture's middle reads clearly.
const lite = (h: string, t = 0.55) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(h.slice(i, i + 2), 16) * (1 - t) + 255 * t).toString(16).padStart(2, '0')).join('');

// Bronze, silver and gold (migration 0091) show as a small coin on an earned gem.
export const TIER_COLOURS = ['', '#D9884A', '#C9D2DE', '#FFD24D'];

export default function GemBadge({ kind, c1, lit, have, need, size = 56, tier = 0 }: {
  kind: string; c1: string; c2?: string; lit: boolean; have?: number; need: number; size?: number; delay?: number; tier?: number;
}) {
  const art = HOLO_ART[kind] || HOLO_ART.social;
  const col = art.colour || c1;
  const id = 'holo-' + kind;
  const frac = Math.max(0, Math.min(1, (have || 0) / need));
  const R = 23.5, round = 2 * Math.PI * R;
  const pic = 'scale(0.064) translate(-256 -256)';
  return (
    <View style={{ width: size, height: size * 52 / 48 }}>
      <Svg width={size} height={size * 52 / 48} viewBox="-24 -25 48 52">
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#2E2446" stopOpacity={0.42} /><Stop offset="1" stopColor="#0E0B1F" stopOpacity={0.55} />
          </LinearGradient>
        </Defs>
        {!lit ? (
          <G>
            <Circle r={R} fill="none" stroke={C.line} strokeWidth={1.6} />
            {frac > 0 ? <Circle r={R} fill="none" stroke={col} strokeWidth={1.6} strokeLinecap="round" strokeDasharray={`${round * frac} ${round}`} transform="rotate(-90)" /> : null}
          </G>
        ) : null}
        <Path d={HEX} fill={`url(#${id})`} />
        <Path d="M0-22L19-11V-3Q0 3-19-3V-11Z" fill="#fff" opacity={0.08} />
        <Path d={HEX} fill="none" stroke={col} strokeOpacity={lit ? 0.9 : 0.4} strokeWidth={1.4} strokeDasharray="10 4 2 4" />
        <G opacity={lit ? 0.22 : 0.1}>
          {[-12, -6, 0, 6, 12].map((y) => <Path key={y} d={`M-16 ${y}h32`} stroke={col} strokeWidth={0.5} />)}
        </G>
        {lit ? (
          <G transform={pic}>
            <Path d={art.d} fill={col} stroke={col} strokeWidth={34} strokeOpacity={0.22} strokeLinejoin="round" />
            <Path d={art.d} fill={col} stroke={col} strokeWidth={14} strokeOpacity={0.45} strokeLinejoin="round" />
            <Path d={art.d} fill={lite(col)} />
          </G>
        ) : (
          <G transform={pic} opacity={0.35}><Path d={art.d} fill={col} /></G>
        )}
        {!lit ? (
          <G transform="translate(13,15) scale(0.62)">
            <Circle r={7.5} fill={C.surface} stroke={C.line} strokeWidth={1.5} />
            <Path d="M-3.6-1h7.2v5.5h-7.2z" fill={C.muted} />
            <Path d="M-2.2-1v-2a2.2 2.2 0 0 1 4.4 0v2" stroke={C.muted} strokeWidth={1.5} fill="none" />
          </G>
        ) : tier > 0 ? (
          <G transform="translate(13,15) scale(0.62)">
            <Circle r={7.5} fill={TIER_COLOURS[tier]} stroke="#fff" strokeWidth={1.5} />
            <Path d="M0-4l1.2 2.5 2.8.4-2 2 .5 2.7L0 2.3l-2.5 1.3.5-2.7-2-2 2.8-.4z" fill="#fff" opacity={0.9} />
          </G>
        ) : null}
      </Svg>
    </View>
  );
}
