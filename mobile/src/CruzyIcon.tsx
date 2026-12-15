// Cruzy's own icons for the Home "What's the move?" card (Sarah, 2026-12-15: no emojis). Line drawings in the
// look's colour with the red, amber and green status lights worked in, so they read as Cruzy's and not stock.
import React from 'react';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { C } from './theme';

export type CruzyIconName = 'go' | 'crawl' | 'plans' | 'on' | 'crew' | 'find' | 'settings';

export default function CruzyIcon({ name, size, colour }: { name: CruzyIconName; size: number; colour: string }) {
  const G = C.on, A = C.thinking, R = C.off;
  const line = { fill: 'none', stroke: colour, strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  let body: React.ReactNode = null;
  switch (name) {
    case 'go':      // the logo's chat bubble with its three lights
      body = <>
        <Path d="M5 18a9 9 0 1 1 3.5 2.3L4 21l1-3z" {...line} />
        <Circle cx={9} cy={12} r={1.6} fill={R} /><Circle cx={13} cy={12} r={1.6} fill={A} /><Circle cx={17} cy={12} r={1.9} fill={G} />
      </>; break;
    case 'crawl':   // a dotted walking trail through three stops
      body = <>
        <Path d="M5 19c3 0 3-5 7-5s4-6 7-6" {...line} strokeDasharray="2 3" />
        <Circle cx={5} cy={19} r={2.2} fill={R} /><Circle cx={12} cy={14} r={2.2} fill={A} /><Circle cx={19} cy={8} r={2.6} fill={G} />
      </>; break;
    case 'plans':   // a calendar with one day lit green
      body = <>
        <Rect x={4} y={5} width={16} height={15} rx={3} {...line} />
        <Path d="M4 10h16M9 3v4M15 3v4" {...line} />
        <Circle cx={9} cy={15} r={1.5} fill={colour} opacity={0.35} /><Circle cx={15} cy={15} r={2} fill={G} />
      </>; break;
    case 'on':      // a ticket stub with an amber star
      body = <>
        <Path d="M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4z" {...line} />
        <Path d="M9 7v10" {...line} strokeWidth={1.6} strokeDasharray="1.5 2" />
        <Path d="M15 9.5l.8 1.7 1.8.2-1.3 1.2.4 1.8-1.7-.9-1.7.9.4-1.8-1.3-1.2 1.8-.2z" fill={A} />
      </>; break;
    case 'crew':    // three friends' circles overlapping, green where they're all free
      body = <>
        <Circle cx={9} cy={10} r={4.5} {...line} /><Circle cx={15} cy={10} r={4.5} {...line} /><Circle cx={12} cy={15} r={4.5} {...line} />
        <Circle cx={12} cy={11.5} r={1.6} fill={G} />
      </>; break;
    case 'find':    // a magnifier over a green map pin dot
      body = <>
        <Circle cx={10.5} cy={10.5} r={6.5} {...line} /><Path d="M15.5 15.5L20 20" {...line} />
        <Circle cx={10.5} cy={10.5} r={2.2} fill={G} />
      </>; break;
    case 'settings':  // three sliders, one per light
      body = <>
        <Path d="M4 6h16M4 12h16M4 18h16" {...line} opacity={0.5} />
        <Circle cx={8} cy={6} r={2.2} fill={R} /><Circle cx={15} cy={12} r={2.2} fill={A} /><Circle cx={10} cy={18} r={2.2} fill={G} />
      </>; break;
  }
  return <Svg width={size} height={size} viewBox="0 0 24 24">{body}</Svg>;
}
